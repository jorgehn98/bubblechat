// @ts-nocheck
import { helper } from "../helper";
// Violation: a job reaches another core past its index.ts.
import { service } from "../../low/service";

export const sync = [helper, service];
