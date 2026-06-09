// src/utils/colorUtils.js

// Cache for generated colors
const colorCache = new Map();

/**
 * Generates and caches a color for a given key and user type.
 */
export function getCachedColor(key, UserID) {
  let type;

  if (key === "preview") {
    type = "red";
  } else if (
    UserID === "admin" ||
    (typeof UserID === "string" && UserID.toLowerCase().includes("boss"))
  ) {
    type = "blue";
  } else {
    type = "green";
  }

  if (!colorCache.has(key)) {
    let r, g, b;

    if (type === "green") {
      r = Math.floor(Math.random() * 100); // small random red
      g = 235 + Math.floor(Math.random() * 21); // strong green
      b = Math.floor(Math.random() * 100); // small random blue
    } else if (type === "red") {
      r = 235 + Math.floor(Math.random() * 21); // strong red
      g = Math.floor(Math.random() * 100);
      b = Math.floor(Math.random() * 100);
    } else if (type === "blue") {
      r = Math.floor(Math.random() * 100);
      g = Math.floor(Math.random() * 100);
      b = 235 + Math.floor(Math.random() * 21); // strong blue
    }

    colorCache.set(key, [r, g, b]);
  }

  return colorCache.get(key);
}
