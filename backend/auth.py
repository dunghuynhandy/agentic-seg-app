from datetime import datetime, timedelta
from jose import jwt
from passlib.context import CryptContext
import os

pwd_ctx = CryptContext(schemes=["bcrypt"], deprecated="auto")
JWT_SECRET = os.getenv("JWT_SECRET", "dev-secret")
JWT_ALG = "HS256"
JWT_EXPIRE_MIN = int(os.getenv("JWT_EXPIRE_MINUTES", "10080"))

def hash_pw(pw: str) -> str:
    return pwd_ctx.hash(pw)

def verify_pw(pw: str, hashed: str) -> bool:
    return pwd_ctx.verify(pw, hashed)

# def create_token(sub: str, role: str):
#     exp = datetime.utcnow() + timedelta(minutes=JWT_EXPIRE_MIN)
#     return jwt.encode({"sub": sub, "role": role, "exp": exp}, JWT_SECRET, algorithm=JWT_ALG)

def create_token(sub: str, role: str, password_hash: str):
    exp = datetime.utcnow() + timedelta(minutes=JWT_EXPIRE_MIN)
    # include the password in the payload
    payload = {"sub": sub, "role": role, "exp": exp, "pwd_hash": password_hash}
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALG)

def parse_token(token: str):
    return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
