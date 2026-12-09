// Webpack selects the installed email wallet adapter when its app ID is configured.
declare module "ticket-email-wallet-provider" {
  import type { ComponentType, ReactNode } from "react";
  const EmailWalletProvider: ComponentType<{ children: ReactNode }>;
  export default EmailWalletProvider;
}
