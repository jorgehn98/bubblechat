// @ts-nocheck
import { db } from "@/platform/db";
import { low } from "@/cores/low";
// Violations: past the public surface, and into presentation.
import { service } from "@/cores/low/service";
import { Button } from "@/ui/button";

export const report = [db, low, service, Button];
