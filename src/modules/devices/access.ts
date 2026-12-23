import { assertPermission, type PolicyUser } from "../auth/permissions";

export function assertDeviceLookupAccess(user: PolicyUser) {
  assertPermission(user, "device:lookup-by-sn");
}
