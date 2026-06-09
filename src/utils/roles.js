/** Supervisor home, batch tools, and management nav (includes boss). */
const SUP_HOME_ROLES = new Set(["supervisor", "admin", "boss"]);

/** Credential page, bulk batch admin tools, accept/reject submitted batches. */
const ADMIN_LIKE_ROLES = new Set(["admin", "boss"]);

export function isSupHomeRole(role) {
  return Boolean(role && SUP_HOME_ROLES.has(role));
}

export function isAdminLike(role) {
  return Boolean(role && ADMIN_LIKE_ROLES.has(role));
}
