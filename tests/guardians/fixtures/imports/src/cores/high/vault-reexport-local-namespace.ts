// Violation: exporting a namespace import passes on every channel.
import * as vault from "@/cores/vault";

export { vault };
