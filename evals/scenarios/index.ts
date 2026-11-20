import type { Scenario } from "../scenario.js";
import { aboveLimit } from "./above-limit.js";
import { alreadyRefunded } from "./already-refunded.js";
import { differentAccount } from "./different-account.js";
import { duplicateCharge } from "./duplicate-charge.js";
import { noDuplicate } from "./no-duplicate.js";

export const scenarios: Scenario[] = [
  duplicateCharge,
  alreadyRefunded,
  aboveLimit,
  noDuplicate,
  differentAccount,
];
