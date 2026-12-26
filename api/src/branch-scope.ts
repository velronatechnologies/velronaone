import type { AuthedRequest } from "./auth";

/** SQL predicate for a row carrying branch_id. A null principal branch is only
 * produced for an explicitly authorized all-branches read. */
export function branchScope(req: AuthedRequest, alias: string, parameter: number) {
  if (!/^[a-z][a-z0-9_]*$/i.test(alias) || !Number.isInteger(parameter) || parameter < 1)
    throw new Error("Invalid internal branch scope expression.");
  return `($${parameter}::uuid IS NULL OR ${alias}.branch_id=$${parameter}::uuid)`;
}

export const selectedBranch = (req: AuthedRequest) => req.principal.branchId;
