from db import SessionLocal, Base, engine
from models import Worker, RoleEnum
from auth import hash_pw

Base.metadata.create_all(bind=engine)
db = SessionLocal()

def ensure_user(username, password, role):
    u = db.query(Worker).filter(Worker.username == username).first()
    if not u:
        u = Worker(username=username, password_hash=hash_pw(password), role=RoleEnum(role))
        db.add(u)
        db.commit()
        print(f"Created {username}/{role}")

ensure_user("alice", "secret123", "labeler")
ensure_user("bob", "review123", "reviewer")
db.close()
