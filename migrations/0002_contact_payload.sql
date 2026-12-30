-- contact messages: path + payload columns per shipsite_contact_messages contract
ALTER TABLE shipsite_contact_messages ADD COLUMN path TEXT NOT NULL DEFAULT '';
ALTER TABLE shipsite_contact_messages ADD COLUMN payload TEXT NOT NULL DEFAULT '{}';
