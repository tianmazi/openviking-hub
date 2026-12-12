//! A correction affects one file. Keep only its snapshot reference and post-image hash locally.
use crate::dreaming::db::DesktopDb;
use crate::fs_util::sha256_hex;
use crate::ov_client::{snapshot_commit_id, OvClient, OvClientError};
use crate::policy::{model::PolicyConfig, router::is_protected_rule_path};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct Correction {
    pub uri: String,
    pub snapshot: String,
    after_hash: Option<String>,
}

fn key(client: &OvClient) -> String {
    format!("last_correction.{}", client.profile_key())
}

pub fn last(db: &DesktopDb, client: &OvClient) -> Result<Option<Correction>, String> {
    let Some(raw) = db.get_kv(&key(client))? else {
        return Ok(None);
    };
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

fn check_target(policy: &PolicyConfig, uri: &str) -> Result<(), String> {
    if !policy.global.can_write()
        || !uri.starts_with("viking://")
        || uri.ends_with('/')
        || is_protected_rule_path(policy, uri)
    {
        return Err("当前模式或规则不允许修改该条目".into());
    }
    Ok(())
}

async fn check_version(client: &OvClient, uri: &str, expected: Option<&str>) -> Result<(), String> {
    let current = match client.read_content(uri, "l2").await {
        Ok(value) => {
            let text = value
                .as_str()
                .or_else(|| value["content"].as_str())
                .ok_or("无法读取远端原文")?;
            Some(sha256_hex(text))
        }
        Err(OvClientError::Api { status: 404, .. }) => None,
        Err(e) => return Err(e.to_string()),
    };
    if current.as_deref() != expected {
        return Err("远端内容已变化，请重新读取后核对差异".into());
    }
    Ok(())
}

/// None for the original means create-only. None for the new content means delete.
pub async fn apply(
    db: &DesktopDb,
    client: &OvClient,
    policy: &PolicyConfig,
    uri: &str,
    original: Option<&str>,
    content: Option<&str>,
) -> Result<Option<Correction>, String> {
    check_target(policy, uri)?;
    let expected = original.map(sha256_hex);
    check_version(client, uri, expected.as_deref()).await?;
    if original.is_none() {
        client
            .write_content(uri, content.ok_or("缺少新内容")?)
            .await
            .map_err(|e| e.to_string())?;
        return Ok(None);
    }
    let snapshot = client
        .snapshot_commit("before-memory-correction", Some(vec![uri.into()]))
        .await
        .map_err(|e| e.to_string())?;
    let correction = Correction {
        uri: uri.into(),
        snapshot: snapshot_commit_id(&snapshot)
            .ok_or("未取得快照标识，已停止修改")?
            .into(),
        after_hash: content.map(sha256_hex),
    };
    // Creating a snapshot can be slow. Revalidate immediately before the mutation.
    check_version(client, uri, expected.as_deref()).await?;
    match content {
        Some(text) => client.write_content(uri, text).await,
        None => client.delete_fs(uri, false).await,
    }
    .map_err(|e| e.to_string())?;
    db.set_kv(
        &key(client),
        &serde_json::to_string(&correction).map_err(|e| e.to_string())?,
    )
    .map_err(|e| {
        format!(
            "修改已提交，未能记录撤销信息。快照 {}，{e}",
            correction.snapshot
        )
    })?;
    Ok(Some(correction))
}

pub async fn undo(
    db: &DesktopDb,
    client: &OvClient,
    policy: &PolicyConfig,
    uri: &str,
    snapshot: &str,
) -> Result<(), String> {
    let record = last(db, client)?
        .filter(|r| r.uri == uri && r.snapshot == snapshot)
        .ok_or("可撤销记录已改变，请刷新")?;
    check_target(policy, uri)?;
    check_version(client, uri, record.after_hash.as_deref()).await?;
    client
        .snapshot_restore_scoped(snapshot, Some(uri))
        .await
        .map_err(|e| e.to_string())?;
    db.set_kv(&key(client), "null")
}
