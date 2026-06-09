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
update_metadata = sqlalchemy.text("""
    UPDATE metadata_cr
    SET query_vietnamese = :query_vietnamese
    WHERE query_id = :query_id
""")
with engine.begin() as conn:
    with open("/home/aiccu/app/backend/translation_restult.jsonl", "r") as f:
        for query in f:
            query = json.loads(query)
            result = conn.execute(update_metadata, {
            "query_vietnamese": query["vn_query"],
            "query_id": query["query_id"],
            })
