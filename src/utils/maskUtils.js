import api from "../api";
import { cocoMaskToPngBase64 } from "./relBase64";

import { getCachedColor } from "./colorUtils";

/**
 * Fetch masks for a given query ID.
 * @param {string|number} queryId - The query ID to fetch masks for.
 * @returns {Promise<Array>} - Resolves with the masks data array, or [] on error.
 */
export async function fetchMasks(queryId) {
  try {
    const response = await api.get("/get_masks", {
      params: { query_id: queryId },
    });
    return response.data;
  } catch (error) {
    console.error("Failed to fetch masks:", error);
    return [];
  }
}

/**
 * Fetch masks and boxes for a given example.
 * Handles API call and converts masks to base64.
 *
 * @param {Object} currentExample - Example object containing `query_id` and `image_name`.
 * @returns {Promise<{ masks: Array, boxes: Array }>} Processed masks and boxes.
 */
export async function fetchMaskBoxes(currentExample) {
  return { masks: [], boxes: [] };
}

/**
 * Clear all masks and boxes both locally and from the backend.
 *
 * @param {Object} params
 * @param {Object} params.currentExample - The current example object (must contain `query_id`).
 * @param {Array} params.selectedMasks - Array of selected mask objects (each must include `name`).
 * @param {Array} params.boxes - Array of box objects (each must include `name`).
 * @param {string|number} params.userId - The current user/chunk ID.
 * @param {Function} params.setBoxes - React state setter for boxes.
 * @param {Function} params.setSelectedMasks - React state setter for selected masks.
 * @param {Function} params.setTempMask - React state setter for temporary mask.
 * @param {Function} params.setPreviewMask - React state setter for preview mask.
 * @param {Function} params.setSelectedMaskName - React state setter for selected mask name.
 * @param {Function} params.setPreviewFromThumbnail - React state setter for preview thumbnail flag.
 *
 * @returns {Promise<boolean>} - Returns `true` if cleared successfully, `false` otherwise.
 */
export async function handleClearAll({
  currentExample,
  selectedMasks,
  boxes,
  userId,
}) {
  if (!currentExample || !currentExample.query_id) {
    console.warn("handleClearAll: invalid currentExample");
    return false;
  }

  try {
    // 🕐 Show waiting cursor
    document.body.style.cursor = "wait";

    // 🔹 Combine all masks & boxes into one list for deletion
    const allItems = [...(selectedMasks || []), ...(boxes || [])];

    if (allItems.length === 0) {
      console.log("No masks or boxes to clear.");
      return true;
    }

    // 🔹 Send all deletion requests concurrently
    await Promise.all(
      allItems.map((item) =>
        api.post("/clear_mask", {
          query_id: currentExample.query_id,
          mask: item.name,
          user_id: userId,
        })
      )
    );

    console.log("✅ All masks and boxes cleared successfully.");
    return true;
  } catch (error) {
    console.error("❌ Failed to clear masks or boxes:", error);
    return false;
  } finally {
    // 🖱️ Restore cursor
    document.body.style.cursor = "default";
  }
}

// src/utils/tintUtils.js
/**
 * Generate a random string for mask naming.
 */
export function randomMaskName(length = 15) {
  const chars =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let result = "";
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

// Shared tint canvas (used across masks)
const tintCanvas = document.createElement("canvas");
const tintCtx = tintCanvas.getContext("2d", { willReadFrequently: true });

/**
 * Tints a base64 mask image synchronously with a color derived from user ID and mask type.
 */
export function tintMaskSync(maskB64, colorKey, UserID = "user") {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      tintCanvas.width = img.width;
      tintCanvas.height = img.height;
      tintCtx.clearRect(0, 0, img.width, img.height);
      tintCtx.drawImage(img, 0, 0);

      const imageData = tintCtx.getImageData(0, 0, img.width, img.height);
      const data = imageData.data;
      const [r, g, b] = getCachedColor(colorKey, UserID);

      for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3]; // alpha channel
        const brightness = (data[i] + data[i + 1] + data[i + 2]) / 3; // grayscale avg

        // Tint visible pixels
        if (alpha > 0 && brightness > 30) {
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 230;
        } else {
          data[i + 3] = 0;
        }
      }

      tintCtx.putImageData(imageData, 0, 0);
      resolve(tintCanvas.toDataURL("image/png"));
    };
    img.src = maskB64;
  });
}
