// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Test-ETH ticket marketplace. Every purchase stays escrowed until cancellation or settlement.
contract TicketPlatform is ERC721, AccessControl, ReentrancyGuard {
    bytes32 public constant ORGANIZER_ROLE = keccak256("ORGANIZER_ROLE");
    uint256 public constant FEE_BPS = 25;
    address public immutable treasury;
    uint256 public eventCount;
    uint256 public ticketCount;
    uint256 public listingCount;
    uint256 public tradeCount;
    uint256 public totalEscrow;
    uint256 public totalCredits;

    enum EventState { Active, Cancelled, Settled }
    enum TradeState { Escrowed, Refunded, Distributed }
    struct EventInfo {
        address organizer;
        uint64 saleEndsAt;
        uint64 startsAt;
        uint64 endsAt;
        uint64 settlementAt;
        EventState state;
    }
    struct TicketInfo { uint256 eventId; bool used; }
    struct Listing { uint256 ticketId; address seller; uint256 price; bool active; bool primary; }
    struct Trade {
        uint256 ticketId; uint256 eventId; address buyer; address seller;
        uint256 gross; uint256 fee; TradeState state;
    }
    mapping(uint256 => EventInfo) public eventInfo;
    mapping(uint256 => TicketInfo) public ticketInfo;
    mapping(uint256 => Listing) public listings;
    mapping(uint256 => Trade) public trades;
    mapping(uint256 => uint256) public activeListing;
    mapping(address => uint256) public credits;

    error InvalidInput();
    error NotAuthorized();
    error InvalidState();
    error SaleClosed();
    error StaleListing();
    error IncorrectPayment();
    error DirectTransferDisabled();
    error TransferFailed();

    event EventCreated(uint256 indexed eventId, address indexed organizer, uint64 saleEndsAt, uint64 startsAt, uint64 endsAt, uint64 settlementAt);
    event TicketIssued(uint256 indexed ticketId, uint256 indexed eventId, address indexed owner);
    event ListingOpened(uint256 indexed listingId, uint256 indexed ticketId, address indexed seller, uint256 price, bool primary);
    event ListingCancelled(uint256 indexed listingId, uint256 indexed ticketId);
    event Purchased(uint256 indexed tradeId, uint256 indexed ticketId, uint256 indexed eventId, uint256 listingId, address buyer, address seller, uint256 gross, uint256 fee);
    event EventCancelled(uint256 indexed eventId);
    event EventSettled(uint256 indexed eventId);
    event TradeRefunded(uint256 indexed tradeId, address indexed buyer, uint256 amount);
    event TradeDistributed(uint256 indexed tradeId, address indexed seller, uint256 net, uint256 fee);
    event Withdrawal(address indexed recipient, uint256 amount);

    constructor(address admin, address treasury_) ERC721("Ticket Chain", "TICKET") {
        if (admin == address(0) || treasury_ == address(0)) revert InvalidInput();
        treasury = treasury_;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ORGANIZER_ROLE, admin);
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC721, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    function createEvent(uint64 saleEndsAt, uint64 startsAt, uint64 endsAt, uint64 settlementAt)
        external onlyRole(ORGANIZER_ROLE) returns (uint256 id)
    {
        if (saleEndsAt <= block.timestamp || saleEndsAt > startsAt || startsAt >= endsAt || settlementAt < endsAt + 1 days) revert InvalidInput();
        id = ++eventCount;
        eventInfo[id] = EventInfo(msg.sender, saleEndsAt, startsAt, endsAt, settlementAt, EventState.Active);
        emit EventCreated(id, msg.sender, saleEndsAt, startsAt, endsAt, settlementAt);
    }

    function issueTicket(uint256 eventId, uint256 price) external returns (uint256 id) {
        EventInfo storage info = eventInfo[eventId];
        if (info.organizer != msg.sender) revert NotAuthorized();
        _requireSale(eventId);
        if (price == 0) revert InvalidInput();
        id = ++ticketCount;
        ticketInfo[id] = TicketInfo(eventId, false);
        _mint(msg.sender, id);
        emit TicketIssued(id, eventId, msg.sender);
        _openListing(id, price, true);
    }

    function listForResale(uint256 ticketId, uint256 price) external returns (uint256) {
        if (ownerOf(ticketId) != msg.sender) revert NotAuthorized();
        _requireSale(ticketInfo[ticketId].eventId);
        if (ticketInfo[ticketId].used || activeListing[ticketId] != 0) revert InvalidState();
        if (price == 0) revert InvalidInput();
        return _openListing(ticketId, price, false);
    }

    function _openListing(uint256 ticketId, uint256 price, bool primary) private returns (uint256 id) {
        id = ++listingCount;
        listings[id] = Listing(ticketId, msg.sender, price, true, primary);
        activeListing[ticketId] = id;
        emit ListingOpened(id, ticketId, msg.sender, price, primary);
    }

    function cancelListing(uint256 listingId) external {
        Listing storage listing = listings[listingId];
        if (listing.seller != msg.sender) revert NotAuthorized();
        if (!listing.active) revert StaleListing();
        listing.active = false;
        activeListing[listing.ticketId] = 0;
        emit ListingCancelled(listingId, listing.ticketId);
    }

    function buy(uint256 listingId, uint256 expectedPrice) external payable nonReentrant returns (uint256 tradeId) {
        Listing storage listing = listings[listingId];
        if (!listing.active || listing.price != expectedPrice) revert StaleListing();
        uint256 eventId = ticketInfo[listing.ticketId].eventId;
        _requireSale(eventId);
        if (ticketInfo[listing.ticketId].used) revert InvalidState();
        if (msg.sender == listing.seller || ownerOf(listing.ticketId) != listing.seller) revert NotAuthorized();
        if (msg.value != listing.price) revert IncorrectPayment();
        listing.active = false;
        activeListing[listing.ticketId] = 0;
        tradeId = ++tradeCount;
        // Integer division rounds the platform fee down; the remainder belongs to the seller.
        uint256 fee = msg.value * FEE_BPS / 10_000;
        trades[tradeId] = Trade(listing.ticketId, eventId, msg.sender, listing.seller, msg.value, fee, TradeState.Escrowed);
        totalEscrow += msg.value;
        _transfer(listing.seller, msg.sender, listing.ticketId);
        emit Purchased(tradeId, listing.ticketId, eventId, listingId, msg.sender, listing.seller, msg.value, fee);
    }

    function cancelEvent(uint256 eventId) external onlyRole(DEFAULT_ADMIN_ROLE) {
        EventInfo storage info = eventInfo[eventId];
        if (info.organizer == address(0) || info.state != EventState.Active) revert InvalidState();
        // Logical invalidation is O(1): every purchase/entry checks this event state.
        info.state = EventState.Cancelled;
        emit EventCancelled(eventId);
    }

    function settleEvent(uint256 eventId) external onlyRole(DEFAULT_ADMIN_ROLE) {
        EventInfo storage info = eventInfo[eventId];
        if (info.organizer == address(0) || info.state != EventState.Active || block.timestamp < info.settlementAt) revert InvalidState();
        info.state = EventState.Settled;
        emit EventSettled(eventId);
    }

    function claimRefund(uint256 tradeId) external {
        Trade storage trade = trades[tradeId];
        if (trade.buyer != msg.sender) revert NotAuthorized();
        if (trade.state != TradeState.Escrowed || eventInfo[trade.eventId].state != EventState.Cancelled) revert InvalidState();
        trade.state = TradeState.Refunded;
        _credit(msg.sender, trade.gross);
        emit TradeRefunded(tradeId, msg.sender, trade.gross);
    }

    function claimSettlement(uint256 tradeId) external {
        Trade storage trade = trades[tradeId];
        if (trade.seller != msg.sender) revert NotAuthorized();
        if (trade.state != TradeState.Escrowed || eventInfo[trade.eventId].state != EventState.Settled) revert InvalidState();
        trade.state = TradeState.Distributed;
        _credit(trade.seller, trade.gross - trade.fee);
        _credit(treasury, trade.fee);
        emit TradeDistributed(tradeId, trade.seller, trade.gross - trade.fee, trade.fee);
    }

    function _credit(address account, uint256 amount) private {
        totalEscrow -= amount;
        totalCredits += amount;
        credits[account] += amount;
    }

    function withdraw() external nonReentrant {
        uint256 amount = credits[msg.sender];
        if (amount == 0) revert InvalidState();
        credits[msg.sender] = 0;
        totalCredits -= amount;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawal(msg.sender, amount);
    }

    function _requireSale(uint256 eventId) private view {
        EventInfo storage info = eventInfo[eventId];
        if (info.organizer == address(0) || info.state != EventState.Active) revert InvalidState();
        if (block.timestamp >= info.saleEndsAt) revert SaleClosed();
    }

    // Ownership may only move with a recorded, fully escrowed platform purchase.
    function transferFrom(address, address, uint256) public pure override { revert DirectTransferDisabled(); }
    function approve(address, uint256) public pure override { revert DirectTransferDisabled(); }
    function setApprovalForAll(address, bool) public pure override { revert DirectTransferDisabled(); }
}
