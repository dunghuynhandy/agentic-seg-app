import { decode } from "../pages/cocojsutils";

/**
 * Converts a COCO-style RLE {size, counts} mask
 * into a red semi-transparent PNG base64 string (no prefix).
 *
 * Usage:
 *   const b64_str = await cocoMaskToPngBase64(data);
 *   const b64 = `data:image/png;base64,${b64_str}`;
 *   const tinted = await tintMaskSync(b64, "preview");
 */
export async function cocoMaskToPngBase64(maskObj) {
  // 1️⃣ Decode RLE → binary mask (0 or 1)
  const decoded = decode([maskObj]);
  const [height, width] = decoded.shape;
  const maskData = decoded.data; // Uint8Array of 0/1

  // 2️⃣ Create a canvas and RGBA image
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const imgData = ctx.createImageData(width, height);

  // 3️⃣ Fill RGBA data (corrected COCO column-major order)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // COCO RLE is stored column-major → x * height + y
      const idx = x * height + y;
      const val = maskData[idx] ? 255 : 0;
      const j = (y * width + x) * 4;
      imgData.data[j + 0] = 255; // red
      imgData.data[j + 1] = 0; // green
      imgData.data[j + 2] = 0; // blue
      imgData.data[j + 3] = val; // alpha (mask)
    }
  }

  // 4️⃣ Draw to canvas
  // console.log(imgData);
  ctx.putImageData(imgData, 0, 0);

  // 5️⃣ Extract PNG base64 (strip prefix)
  const dataUrl = canvas.toDataURL("image/png");
  // const base64 = dataUrl.split(",")[1]; // remove "data:image/png;base64,"

  return dataUrl;
}
