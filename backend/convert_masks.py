import os
import json
import numpy as np
import pymysql
from tqdm import tqdm
from pycocotools import mask as maskUtils  # pip install pycocotools
from utils import  make_conn
# Directory where all .npy mask files are stored
MASK_DIR = "/home/aiccu/masks"

# 🔧 Change these to your database credentials

def update_rle_from_masks():
    connection = make_conn()
    with connection.cursor() as cursor:
        # Get all masks (you can limit to those missing RLE if you want)
        cursor.execute("SELECT id, query_id, mask FROM masks;")
        rows = cursor.fetchall()

    print(f"🧮 Found {len(rows)} masks to process.\n")

    for row in tqdm(rows, total=len(rows)):
        mask_name = row["mask"]
        query_id = row["query_id"]
        mask_path = os.path.join(MASK_DIR, f"{query_id}/{mask_name}.npy")

        if not os.path.exists(mask_path):
            print(f"❌ No mask file at {mask_path}")
            continue

        try:
            # 1️⃣ Load mask
            mask = np.load(mask_path)

            # 2️⃣ Convert to binary (0/1)
            mask = mask.astype(np.uint8)

            # 3️⃣ Encode using COCO RLE
            rle = maskUtils.encode(np.asfortranarray(mask))
            rle["counts"] = rle["counts"].decode("utf-8")  # convert bytes → str

            # 4️⃣ Build JSON for DB
            rle_json = json.dumps({
                "size": list(mask.shape),
                "counts": rle["counts"]
            })

            # 5️⃣ Update the database
            with connection.cursor() as cursor:
                cursor.execute(
                    "UPDATE masks SET rle = %s WHERE id = %s",
                    (rle_json, row["id"]),
                )
            connection.commit()

            print(f"✅ Updated RLE for mask '{mask_name}' (query_id={query_id})")

        except Exception as e:
            print(f"⚠️ Error processing {mask_name}: {e}")

    connection.close()
    print("\n🎉 Finished updating all masks!")

if __name__ == "__main__":
    update_rle_from_masks()
