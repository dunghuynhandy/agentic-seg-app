from sqlalchemy import Column, Integer, String, Enum
from db import Base
import enum

class RoleEnum(str, enum.Enum):
    labeler = "labeler"
    reviewer = "reviewer"

class Worker(Base):
    __tablename__ = "workers"
    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(64), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    role = Column(Enum(RoleEnum), nullable=False)
