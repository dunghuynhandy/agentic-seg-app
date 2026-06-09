from fastapi import APIRouter, HTTPException, Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import json
from auth import create_token, parse_token
from utils import make_conn

router = APIRouter(prefix="/auth", tags=["Authentication"])
security = HTTPBearer()


# @router.post("/login")
# def login(payload: dict):
#     username = (payload.get("username") or "").strip()
#     password = payload.get("password") or ""

#     if not username or not password:
#         raise HTTPException(status_code=400, detail="Username and password required")

#     conn = make_conn()
#     try:
#         with conn.cursor() as cur:
#             cur.execute("SELECT * FROM workers WHERE username=%s", (username,))
#             user = cur.fetchone()

#         if not user or password != user["password_hash"]:
#             raise HTTPException(status_code=401, detail="Invalid credentials")

#         token = create_token(user["username"], user["role"])
#         return {"token": token, "username": user["username"], "role": user["role"]}

#     finally:
#         conn.close()

@router.post("/login")
def login(payload: dict):
    username = (payload.get("username") or "").strip()
    password = payload.get("password") or ""

    if not username or not password:
        raise HTTPException(status_code=400, detail="Username and password required")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM workers WHERE username=%s", (username,))
            user = cur.fetchone()

        # Column is named password_hash but stores the password as plain text (app convention).
        if not user or password != user["password_hash"]:
            raise HTTPException(status_code=401, detail="Invalid credentials")

        # 2️⃣ pass the stored password_hash into create_token
        token = create_token(user["username"], user["role"], user["password_hash"])
        return {"token": token, "username": user["username"], "role": user["role"]}
    finally:
        conn.close()
        
@router.get("/me")
def me(creds: HTTPAuthorizationCredentials = Depends(security)):
    try:
        payload = parse_token(creds.credentials)
        username = payload.get("sub")
        conn = make_conn()
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM workers WHERE username=%s", (username,))
            user = cur.fetchone()
        print('3'*100)
        print(user)
        # 3️⃣ verify that the token’s password matches the current database value
        if payload.get("pwd_hash") != user["password_hash"]:
            raise HTTPException(status_code=401, detail="Password has been changed")

        return {
            "username": username,
            "role": payload.get("role"),
            "user_id": user["user_id"],
        }
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid token or expired session")
    
# @router.get("/me")
# def me(creds: HTTPAuthorizationCredentials = Depends(security)):
    
#     try:
#         payload = parse_token(creds.credentials)
#         print("1"*100)
#         print(payload)
#         payload_username = payload.get("sub")
#         conn = make_conn()
#         with conn.cursor() as cur:
#             cur.execute("SELECT * FROM workers WHERE username=%s", (payload_username,))
#             user = cur.fetchone()
#         return {
#             "username": payload.get("sub"),
#             "role": payload.get("role"),
#             "user_id": user.get("user_id"),
#         }
#     except Exception:
#         raise HTTPException(status_code=401, detail="Invalid token or expired session")


@router.post("/create_user")
def create_user(payload: dict):
    username = payload.get("username")
    password = payload.get("password")
    role = payload.get("role")

    if not username or not password or role not in ["labeler", "reviewer"]:
        raise HTTPException(status_code=400, detail="Invalid input")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM workers WHERE username=%s", (username,))
            existing = cur.fetchone()
            if existing:
                raise HTTPException(status_code=400, detail="Username already exists")

            if role == "labeler":
                cur.execute("SELECT COUNT(*) AS count FROM workers WHERE role='labeler'")
                labeler_count = cur.fetchone()["count"]
                if labeler_count >= 10:
                    raise HTTPException(status_code=403, detail="Labeler limit (10) reached")
                next_id = labeler_count + 1
                user_id = f"labeler_{next_id}"
            else:
                cur.execute("SELECT COUNT(*) AS count FROM workers WHERE role='reviewer'")
                reviewer_count = cur.fetchone()["count"]
                next_id = reviewer_count + 1
                user_id = f"reviewer_{next_id}"

            cur.execute(
                "INSERT INTO workers (user_id, username, password_hash, role) VALUES (%s, %s, %s, %s)",
                (user_id, username, password, role),
            )
            conn.commit()

        return {
            "message": f"User {username} created successfully as {role}",
            "user_id": user_id,
        }

    finally:
        conn.close()
