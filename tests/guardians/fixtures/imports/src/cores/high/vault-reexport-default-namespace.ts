// Violation: `export default` of a namespace import passes on every channel.
import * as vault from "@/cores/vault";

export default vault;
