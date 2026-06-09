from google.cloud.sql.connector import Connector, IPTypes
import sqlalchemy
import pandas as pd
from utils import make_conn

# Connect to DB once
conn = make_conn()

batch_size = 100
batch_id = 861

# Loop through all chunk_ids
for chunk_id in range(1, 41):
    with conn.cursor() as cursor:
        cursor.execute(
            "SELECT query_id, chunk_id FROM metadata WHERE chunk_id = %s AND image_name LIKE 'batch_3%%' ORDER BY query_id;",
            (chunk_id,)
        )
        rows = cursor.fetchall()
        print(rows)

    if not rows:
        print(f"⚠️ No rows found for chunk_id {chunk_id}")
        continue

    # Create DataFrame
    metadata = pd.DataFrame(rows, columns=["query_id", "chunk_id"])
    print(f"Chunk {chunk_id}: {len(metadata)} rows")

    # Update batches for this chunk
    with conn.cursor() as cursor:
        for start in range(0, len(metadata), batch_size):
            end = start + batch_size
            batch_rows = metadata.iloc[start:end]

            # Increment batch_id for each loop
            batch_id += 1

            data_to_update = [(batch_id, int(qid)) for qid in batch_rows["query_id"]]
            cursor.executemany(
                "UPDATE metadata SET batch = %s WHERE query_id = %s;",
                data_to_update
            )

            print(f"✅ Chunk {chunk_id} → batch {batch_id} updated for rows {start}–{end}")

        conn.commit()

# Close connection after all chunks are done
conn.close()
print("🎉 All batches updated successfully across all chunks!")
