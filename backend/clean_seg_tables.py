#!/usr/bin/env python3
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import make_conn

conn = make_conn()
with conn.cursor() as cur:
    cur.execute('SET FOREIGN_KEY_CHECKS=0')
    cur.execute('TRUNCATE TABLE masks_seg');          print('✅ masks_seg cleared')
    cur.execute('TRUNCATE TABLE metadata_seg');       print('✅ metadata_seg cleared')
    cur.execute('TRUNCATE TABLE batch_metadata_seg'); print('✅ batch_metadata_seg cleared')
    cur.execute('SET FOREIGN_KEY_CHECKS=1')
conn.commit()
conn.close()
print('Done.')
