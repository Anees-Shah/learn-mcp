import { ENTERPRISE } from "../helpers.ts";
import { dataMatrix } from "./matrix.ts";

dataMatrix({ database: ENTERPRISE, role: "stockroom_enterprise", memberships: 1 });
