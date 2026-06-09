import os
import json
import random
import string
import numpy as np
from tqdm import tqdm
import pycocotools.mask as mask_util
from google.cloud.sql.connector import Connector, IPTypes
import sqlalchemy
from PIL import Image

# ------------------ CONFIG ------------------ #
os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = "/home/aiccu/sql-connection-example/sa.json"

INSTANCE_CONNECTION_NAME = "falcon-training-gpu:us-central1:vlm-labeling"
DB_USER = "andy"
DB_PASS = "ap,B3Z,O0|YJ3cR@"
DB_NAME = "sam2"

# ------------------------------------------- #

def generate_random_string(length=15):
    return ''.join(random.choice(string.ascii_letters + string.digits) for _ in range(length))

# ---------- CLOUD SQL CONNECTION ---------- #
connector = Connector()

def getconn():
    return connector.connect(
        INSTANCE_CONNECTION_NAME,
        "pymysql",
        user=DB_USER,
        password=DB_PASS,
        db=DB_NAME,
        ip_type=IPTypes.PUBLIC,
    )

engine = sqlalchemy.create_engine("mysql+pymysql://", creator=getconn)



# ---------- SQL QUERIES ---------- #
insert_metadata = sqlalchemy.text("""
    INSERT INTO metadata_cr (image_path, image_name, query, batch, boxes, level)
    VALUES (:image_path, :image_name, :query, :batch, :boxes, :level)
""")


with open("/home/aiccu/app/backend/resized_bbox_data_multiprocess_4.json", "r") as f:
    sub_data = json.load(f)
sub_data = sub_data

batch_id = 613
n = 0

with engine.begin() as conn:
    for item in tqdm(sub_data):
        image_path = item["image_path"]
        image_name = item["image_name"]
        boxes = item["bbox"]
        query_text = item["expression"]


        # -------- Insert metadata -------- #
        result = conn.execute(insert_metadata, {
            "image_path": image_path,
            "image_name": image_name,
            "query": query_text,
            "batch": batch_id,
            "boxes": json.dumps(boxes),
            "level": 4
        })

        # cycling batch logic
        n += 1
        if n > 500:
            batch_id += 1
            n = 0
print(batch_id)
print("✅ Done. Metadata + resized masks inserted into DB.")
