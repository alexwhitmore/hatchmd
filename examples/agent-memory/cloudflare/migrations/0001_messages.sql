-- Each conversation's turns, so a follow-up ("and the other one?") has its context.
-- What's worth keeping goes to the vault as notes, where people can read and edit it.
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX messages_by_conversation ON messages (conversation, id);
