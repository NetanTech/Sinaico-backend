// Matches the matrix shown on the Users & roles screen.
// Inventory Staff can create and edit products and can resolve alerts,
// which is what that screen shows. The PRD still marks those two cells
// "to confirm". The server follows the screen so the two stay in step.
export const ROLES = [
  "Administrator",
  "Inventory Manager",
  "Inventory Staff",
  "Read-only User",
];

export const MATRIX = [
  {
    key: "viewInventory",
    action: "View inventory and overview",
    access: ["yes", "yes", "yes", "yes"],
  },
  {
    key: "editProducts",
    action: "Create or edit products",
    access: ["yes", "yes", "yes", "no"],
  },
  {
    key: "archiveProducts",
    action: "Archive a product",
    access: ["yes", "yes", "no", "no"],
  },
  {
    key: "recordStock",
    action: "Record stock movements",
    access: ["yes", "yes", "yes", "no"],
  },
  {
    key: "setMinimumStock",
    action: "Set minimum stock levels",
    access: ["yes", "yes", "no", "no"],
  },
  {
    key: "acknowledgeAlerts",
    action: "View and acknowledge alerts",
    access: ["yes", "yes", "yes", "view"],
  },
  {
    key: "resolveAlerts",
    action: "Resolve alerts",
    access: ["yes", "yes", "yes", "no"],
  },
  {
    key: "viewChangeLog",
    action: "View change log",
    access: ["yes", "yes", "no", "no"],
  },
  {
    key: "manageUsers",
    action: "Manage users and roles",
    access: ["yes", "no", "no", "no"],
  },
  {
    key: "changeSettings",
    action: "Change system settings",
    access: ["yes", "no", "no", "no"],
  },
];

const byKey = Object.fromEntries(MATRIX.map((row) => [row.key, row]));

export function roleAllows(role, key) {
  const row = byKey[key];
  if (!row) return false;
  const index = ROLES.indexOf(role);
  if (index < 0) return false;
  return row.access[index] === "yes";
}

export function permissionMatrix() {
  return MATRIX.map((row) => ({
    action: row.action,
    access: ROLES.map((role, index) => ({ role, access: row.access[index] })),
  }));
}
