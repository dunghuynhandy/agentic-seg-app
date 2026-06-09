# utils.py
import os
import pymysql
from google.cloud.sql.connector import Connector, IPTypes
from pymysql.cursors import DictCursor

# ======== CONFIG ========
os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = "/home/aiccu/sql-connection-example/sa.json"

INSTANCE_CONNECTION_NAME = "falcon-training-gpu:us-central1:vlm-labeling"
DB_USER = "andy"
DB_PASS = "ap,B3Z,O0|YJ3cR@"
DB_NAME = "agentic_seg_app"

connector = None


def init_connector():
    """Initialize the global Cloud SQL connector (once at startup)."""
    global connector
    if connector is None:
        connector = Connector()
        print("✅ Cloud SQL connector initialized.")
    return connector


def close_connector():
    """Close the Cloud SQL connector on shutdown."""
    global connector
    if connector is not None:
        connector.close()
        print("🧹 Cloud SQL connector closed.")
        connector = None


def make_conn(db=DB_NAME):
    """Return a new secure pymysql DictCursor connection to Cloud SQL."""
    global connector
    if connector is None:
        connector = init_connector()

    conn = connector.connect(
        INSTANCE_CONNECTION_NAME,
        "pymysql",
        user=DB_USER,
        password=DB_PASS,
        db=db,
        cursorclass=DictCursor,  # ✅ this ensures rows are dicts
        ip_type=IPTypes.PUBLIC,  # use PRIVATE if on same VPC
    )
    return conn



# import pymysql.cursors

# def make_local_conn(db="sam2"):
#     return pymysql.connect(
#         host='127.0.0.1',      # USE TCP, not localhost socket
#         user='sam2',           # your new MySQL user
#         password='sam2',       # your password
#         db=db,
#         charset='utf8mb4',
#         cursorclass=pymysql.cursors.DictCursor
#     )

# conn_local = make_local_conn()

# with conn_local.cursor() as cur:
#     cur.execute("SELECT * FROM masks LIMIT 10;")
#     rows = cur.fetchall()

# print(rows)