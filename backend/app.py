from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from auth import parse_token, hash_pw
from roles import ADMIN_LIKE
from utils import make_conn

from app_auth_routes import router as auth_router
from app_seg_labeling_routes import router as seg_labeling_router

app = FastAPI(title="Segmentation Labeling App")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(seg_labeling_router)

security = HTTPBearer()

# ── Admin: view / update worker credentials ───────────────────────────────────

@app.get("/supervisor/credential")
def get_credential(creds: HTTPAuthorizationCredentials = Depends(security)):
    caller = parse_token(creds.credentials)
    if caller["role"] not in ADMIN_LIKE:
        raise HTTPException(status_code=403, detail="Permission denied")
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id, username, role, password_hash FROM workers ORDER BY role, username")
            rows = cur.fetchall()
        # Admin cannot see boss accounts — only boss can see everyone
        if caller["role"] != "boss":
            rows = [r for r in rows if r["role"] != "boss"]
        labelers    = [r for r in rows if r["role"] == "labeler"]
        supervisors = [r for r in rows if r["role"] in ("supervisor", "admin", "boss")]
        return {"labelers": labelers, "supervisors": supervisors}
    finally:
        conn.close()


class PasswordUpdate(BaseModel):
    user_id: str
    new_password: str


@app.post("/save_password")
def save_password(
    data: PasswordUpdate,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    user = parse_token(creds.credentials)
    if user["role"] not in ADMIN_LIKE:
        raise HTTPException(status_code=403, detail="Permission denied")
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE workers SET password_hash = %s WHERE user_id = %s",
                (data.new_password, data.user_id),
            )
            conn.commit()
        return {"status": "success"}
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        conn.close()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)
