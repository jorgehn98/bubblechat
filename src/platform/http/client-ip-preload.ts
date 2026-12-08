// Entry of the preload bundle (pnpm build:cli): node --import ./cli/client-ip-preload.mjs server.js
import { installClientIpChannel } from "./client-ip";

installClientIpChannel();