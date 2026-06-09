from tqdm import tqdm
import pandas as pd
from utils import make_conn

# Load batch list
conn = make_conn()
data = pd.read_csv("/home/aiccu/metadata_cr.csv")
data = data.to_dict("records")
# <-- FIX: PyMySQL placeholder syntax
insert_batch = """
    INSERT INTO batch_metadata_cr (labeler_id, batch)
    VALUES (%s, %s)
"""

# Single connection (faster)
conn = make_conn()
with conn.cursor() as cur:
    for item in tqdm(data, desc="Inserting batches"):
        cur.execute(
            insert_batch,
            (item["labeler_id"], item["batch"])   # tuple, not dict
        )

conn.commit()
conn.close()
