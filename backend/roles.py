"""Central role sets for authorization (boss ≈ admin for app management)."""

# Supervisor UI: batches, workers, batch management, overall metadata
SUPERVISOR_SCOPE = frozenset({"supervisor", "admin", "boss"})

# Query-level sup review edits (reviewers included)
SUPERVISOR_REVIEW = frozenset({"reviewer", "admin", "supervisor", "boss"})

# Single-query labeling fetch
LABELING_QUERY = frozenset({"reviewer", "labeler", "supervisor", "admin", "boss"})

# Tags on batches
TAG_ROLES = frozenset({"supervisor", "admin", "labeler", "boss"})

# Feedback archive toggle
ARCHIVE_ROLES = frozenset({"labeler", "supervisor", "admin", "boss"})

# Paginated all-feedback view
ALL_FEEDBACK = frozenset({"reviewer", "supervisor", "admin", "boss"})

# Credentials UI + worker passwords (admin and boss)
ADMIN_LIKE = frozenset({"admin", "boss"})
