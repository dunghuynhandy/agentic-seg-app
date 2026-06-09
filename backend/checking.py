@app.get("/labeling/get_metadata/{batch_id}")
def get_labeling_items(
    batch_id,
    creds: HTTPAuthorizationCredentials = Depends(security)):
    payload = parse_token(creds.credentials)
    username = payload.get("sub")
    role = payload.get("role")
    batch_id = int(batch_id)
    if role != "labeler":
        raise HTTPException(status_code=403, detail="Only labelers can access labeling items")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            # Find user_id for this labeler
            cur.execute("SELECT user_id, username, role FROM workers WHERE username=%s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")

            # You could instead fetch from a real 'labeling_items' table
            # For now, we just simulate personalized data
        user_id = user["user_id"]
        labeler_id = user_id.replace("labeler_", "")
        
        with conn.cursor() as cursor:
            cursor.execute(f"SELECT * FROM batch_metadata where batch = {batch_id} and labeler_id= {labeler_id};")
            batch_metadata = pd.DataFrame(cursor.fetchall())
            
        if len(batch_metadata) == 0:
            return {"metadata": [], "user": user_id, "batch":batch_id}
        
        
        with conn.cursor() as cursor:
            cursor.execute(f"SELECT * FROM metadata where batch = {batch_id};")
            metadata = pd.DataFrame(cursor.fetchall())
        
        with conn.cursor() as cursor:
            cursor.execute(f"SELECT query_id, status FROM query_logs;")
            status = pd.DataFrame(cursor.fetchall())
        if len(status) == 0:
            metadata["status"] = np.nan
        else:
            status = status.drop_duplicates(subset="query_id", keep="last")
            metadata = pd.merge(metadata, status, on="query_id", how="left")
            
        with conn.cursor() as cursor:
            cursor.execute(f"SELECT query_id, status, comment  FROM sup_review;")
            review = pd.DataFrame(cursor.fetchall())
            review = review.drop_duplicates(subset="query_id", keep="last")
            
        if len(review) == 0:
            metadata["review_status"] = "unreview"
            metadata["comment"] = np.nan
        else:
            review = review.rename(columns={'status': 'review_status'})
            metadata = metadata.merge(review, on="query_id", how="left").fillna(np.nan)
            
            
        metadata = metadata.replace([np.nan, np.inf, -np.inf], None)
        metadata = metadata[metadata["batch"] == batch_id]
        
        metadata = metadata.to_dict("records")
        return {"metadata": metadata, "user": user_id, "batch":batch_id}
    finally:
        conn.close()