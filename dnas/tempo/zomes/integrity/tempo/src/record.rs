use hdi::prelude::*;

/// The largest `content` in bytes.
pub const MAX_CONTENT: usize = 65536;
/// The longest `kind` in characters.
pub const MAX_KIND: usize = 64;
/// The most agents in `people`.
pub const MAX_PEOPLE: usize = 256;

/// Who may update or delete a record. Fixed at creation.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum EditRule {
    /// Only the creator.
    Creator,
    /// The creator and the agents in `people`.
    People,
    /// Any member of the group.
    Anyone,
}

/// The one entry type. The meaning of a record is its `kind` and its JSON
/// `content`, which the UI defines. Validation checks only the shape and the
/// edit rule.
#[hdk_entry_helper]
#[derive(Clone, PartialEq)]
pub struct TempoRecord {
    pub kind: String,
    pub creator: AgentPubKey,
    pub edit: EditRule,
    pub people: Vec<AgentPubKey>,
    pub content: String,
}

fn check_shape(r: &TempoRecord) -> Result<(), String> {
    let kind_len = r.kind.chars().count();
    if kind_len == 0 || kind_len > MAX_KIND {
        return Err(format!("kind must be 1 to {MAX_KIND} characters"));
    }
    if r.people.len() > MAX_PEOPLE {
        return Err(format!("people must have at most {MAX_PEOPLE} entries"));
    }
    if r.content.len() > MAX_CONTENT {
        return Err(format!("content must be at most {MAX_CONTENT} bytes"));
    }
    serde_json::from_str::<serde_json::Value>(&r.content)
        .map_err(|e| format!("content must be JSON: {e}"))?;
    Ok(())
}

/// Whether `author` has the edit right on `prev`.
pub fn may_edit(prev: &TempoRecord, author: &AgentPubKey) -> bool {
    *author == prev.creator
        || match prev.edit {
            EditRule::Anyone => true,
            EditRule::People => prev.people.contains(author),
            EditRule::Creator => false,
        }
}

pub fn check_create(r: &TempoRecord, author: &AgentPubKey) -> Result<(), String> {
    if *author != r.creator {
        return Err("the author of a record must be its creator".into());
    }
    check_shape(r)
}

pub fn check_update(
    prev: &TempoRecord,
    next: &TempoRecord,
    author: &AgentPubKey,
) -> Result<(), String> {
    check_shape(next)?;
    if next.kind != prev.kind || next.creator != prev.creator || next.edit != prev.edit {
        return Err("an update cannot change kind, creator or edit".into());
    }
    if !may_edit(prev, author) {
        return Err("the author has no edit right on this record".into());
    }
    Ok(())
}

pub fn check_delete(prev: &TempoRecord, author: &AgentPubKey) -> Result<(), String> {
    if !may_edit(prev, author) {
        return Err("the author has no edit right on this record".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(n: u8) -> AgentPubKey {
        AgentPubKey::from_raw_36(vec![n; 36])
    }

    fn rec(edit: EditRule, people: Vec<AgentPubKey>) -> TempoRecord {
        TempoRecord {
            kind: "event".into(),
            creator: agent(1),
            edit,
            people,
            content: r#"{"v":1}"#.into(),
        }
    }

    #[test]
    fn create_valid() {
        assert!(check_create(&rec(EditRule::Anyone, vec![]), &agent(1)).is_ok());
    }

    #[test]
    fn create_author_must_be_creator() {
        assert!(check_create(&rec(EditRule::Anyone, vec![]), &agent(2)).is_err());
    }

    #[test]
    fn create_rejects_bad_json() {
        let mut r = rec(EditRule::Anyone, vec![]);
        r.content = r#"{"v":"#.into();
        assert!(check_create(&r, &agent(1)).is_err());
    }

    #[test]
    fn create_rejects_big_content() {
        let mut r = rec(EditRule::Anyone, vec![]);
        r.content = format!("\"{}\"", "x".repeat(65536));
        assert!(check_create(&r, &agent(1)).is_err());
        r.content = format!("\"{}\"", "x".repeat(65534));
        assert_eq!(r.content.len(), 65536);
        assert!(check_create(&r, &agent(1)).is_ok());
    }

    #[test]
    fn create_rejects_kind_len() {
        let mut r = rec(EditRule::Anyone, vec![]);
        r.kind = "".into();
        assert!(check_create(&r, &agent(1)).is_err());
        r.kind = "k".repeat(65);
        assert!(check_create(&r, &agent(1)).is_err());
        r.kind = "k".repeat(64);
        assert!(check_create(&r, &agent(1)).is_ok());
    }

    #[test]
    fn create_rejects_too_many_people() {
        let many: Vec<AgentPubKey> = (0..257).map(|i| agent((i % 250) as u8)).collect();
        assert!(check_create(&rec(EditRule::People, many.clone()), &agent(1)).is_err());
        assert!(check_create(&rec(EditRule::People, many[..256].to_vec()), &agent(1)).is_ok());
    }

    fn table() -> Vec<(EditRule, Vec<AgentPubKey>, AgentPubKey, bool)> {
        vec![
            (EditRule::Creator, vec![], agent(1), true),
            (EditRule::Creator, vec![agent(2)], agent(2), false),
            (EditRule::People, vec![agent(2)], agent(2), true),
            (EditRule::People, vec![agent(2)], agent(3), false),
            (EditRule::Anyone, vec![], agent(3), true),
        ]
    }

    #[test]
    fn update_table() {
        for (edit, people, author, ok) in table() {
            let prev = rec(edit.clone(), people.clone());
            let mut next = prev.clone();
            next.content = r#"{"v":1,"title":"x"}"#.into();
            assert_eq!(check_update(&prev, &next, &author).is_ok(), ok, "{edit:?} {author:?}");
        }
    }

    #[test]
    fn update_cannot_change_kind_creator_or_edit() {
        let prev = rec(EditRule::Anyone, vec![]);
        let mut a = prev.clone();
        a.kind = "busy".into();
        assert!(check_update(&prev, &a, &agent(1)).is_err());
        let mut b = prev.clone();
        b.creator = agent(2);
        assert!(check_update(&prev, &b, &agent(1)).is_err());
        let mut c = prev.clone();
        c.edit = EditRule::Creator;
        assert!(check_update(&prev, &c, &agent(1)).is_err());
    }

    #[test]
    fn update_checks_content() {
        let prev = rec(EditRule::Anyone, vec![]);
        let mut next = prev.clone();
        next.content = "nope".into();
        assert!(check_update(&prev, &next, &agent(1)).is_err());
    }

    #[test]
    fn delete_table() {
        for (edit, people, author, ok) in table() {
            let prev = rec(edit.clone(), people);
            assert_eq!(check_delete(&prev, &author).is_ok(), ok, "{edit:?} {author:?}");
        }
    }
}
