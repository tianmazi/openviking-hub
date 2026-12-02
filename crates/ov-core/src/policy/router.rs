use crate::fs_util::sha256_hex;
use crate::platform::{silent_command, PlatformPaths};
use crate::policy::model::{AgentId, MemoryCategory, PolicyConfig, ResolvedRoute, RouteMatchSource};
use globset::{Glob, GlobSetBuilder};
use std::fs;
use std::path::Path;

pub const USER_MEMORIES_URI: &str = "viking://~/memories/";

pub fn current_os_label() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

/// Read a dated event directory as midnight UTC.
pub fn event_path_date_timestamp(uri: &str) -> Option<i64> {
    uri.match_indices("/events/").find_map(|(index, prefix)| {
        let mut parts = uri[index + prefix.len()..].splitn(4, '/');
        let (year, month, day) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next()?.is_empty()
            || [(year, 4), (month, 2), (day, 2)]
                .into_iter()
                .any(|(part, len)| part.len() != len || !part.bytes().all(|b| b.is_ascii_digit()))
        {
            return None;
        }
        Some(
            chrono::NaiveDate::from_ymd_opt(year.parse().ok()?, month.parse().ok()?, day.parse().ok()?)?
                .and_hms_opt(0, 0, 0)?
                .and_utc()
                .timestamp(),
        )
    })
}

/// Detect explicit environment names in recall queries.
pub fn detect_query_env(text: &str) -> Option<&'static str> {
    let text = text.to_ascii_lowercase();
    let is_word = |ch: char| ch.is_ascii_alphanumeric() || ch == '_';
    let mut prod = text.contains("生产环境") || text.contains("线上环境");
    let mut pre = text.contains("预发");
    let mut fat = text.contains("测试环境")
        || text.match_indices("env-").any(|(index, prefix)| {
            let digits = &text[index + prefix.len()..];
            let rest = digits.trim_start_matches(|ch: char| ch.is_ascii_digit());
            rest.len() < digits.len()
                && !text[..index].chars().next_back().is_some_and(is_word)
                && !rest.chars().next().is_some_and(is_word)
        });
    let mut dev = text.contains("开发环境");
    let mut local = text.contains("本机环境");
    for token in text.split(|ch| !is_word(ch)) {
        match token {
            "prod" | "production" => prod = true,
            "pre" | "preprod" => pre = true,
            "fat" | "uat" => fat = true,
            "dev" => dev = true,
            "local" => local = true,
            _ => {}
        }
    }
    let mut matched = None;
    for (mentioned, env) in [
        (prod, "prod"),
        (pre, "pre"),
        (fat, "fat"),
        (dev, "dev"),
        (local, "local"),
    ] {
        if mentioned {
            if matched.is_some() {
                return None;
            }
            matched = Some(env);
        }
    }
    matched
}

/// Return the exact user-memory category directory only when `uri` points inside
/// a user memories category folder (never project resources or filename substrings).
pub fn user_memory_category(uri: &str) -> Option<MemoryCategory> {
    let lower = uri.trim().to_ascii_lowercase();
    let path = lower.strip_prefix("viking://")?;
    if path.starts_with("agent/")
        || path.starts_with("resources/")
        || path.starts_with("~/resources/")
    {
        return None;
    }
    let after_memories = path
        .strip_prefix("~/memories/")
        .or_else(|| path.strip_prefix("user/memories/"))
        .or_else(|| {
            let rest = path.strip_prefix("user/")?;
            let (_, tail) = rest.split_once("/memories/")?;
            Some(tail)
        })?;
    match after_memories.split('/').next()? {
        "profile" => Some(MemoryCategory::Profile),
        "profile.md" if after_memories == "profile.md" => Some(MemoryCategory::Profile),
        "preferences" => Some(MemoryCategory::Preferences),
        "entities" => Some(MemoryCategory::Entities),
        "events" => Some(MemoryCategory::Events),
        "cases" => Some(MemoryCategory::Cases),
        "patterns" => Some(MemoryCategory::Patterns),
        _ => None,
    }
}

/// Collect up to three distinct machine-local paths from a Markdown body.
pub fn detect_local_path_signals(raw: &str) -> Vec<String> {
    let body = crate::provenance::split_frontmatter(raw).1;
    let mut signals = Vec::new();
    let mut offset = 0;
    while let Some(current) = body[offset..].chars().next() {
        let rest = &body[offset..];
        let prefix = &body[..offset];
        let previous = prefix.chars().next_back();
        let is_url = ["viking://", "http://", "https://"].iter().any(|scheme| {
            rest.get(..scheme.len())
                .is_some_and(|start| start.eq_ignore_ascii_case(scheme))
        });
        let is_file_scheme = prefix
            .len()
            .checked_sub(7)
            .and_then(|start| prefix.get(start..))
            .is_some_and(|tail| tail.eq_ignore_ascii_case("file://"));
        let is_file_triple_slash = prefix
            .len()
            .checked_sub(8)
            .and_then(|start| prefix.get(start..))
            .is_some_and(|tail| tail.eq_ignore_ascii_case("file:///"));
        let drive = matches!(rest.as_bytes(), [letter, b':', b'\\' | b'/', ..] if letter.is_ascii_alphabetic())
            && (is_file_triple_slash
                || previous.is_none_or(|ch| {
                    ch.is_whitespace() || matches!(ch, '(' | '（' | '[' | '`' | '"' | '\'' | '：' | ':')
                }));
        let unc = rest.starts_with(r"\\") && previous != Some('\\');
        let posix_root = ["/Users/", "/home/", "/etc/", "/var/", "/opt/", "/mnt/"]
            .into_iter()
            .find(|root| rest.starts_with(*root))
            .filter(|_| {
                (!prefix.ends_with("://") || is_file_scheme)
                    && !previous.is_some_and(char::is_alphanumeric)
            });

        if is_url || drive || unc || posix_root.is_some() {
            let end = rest
                .find(|ch: char| {
                    ch.is_whitespace()
                        || matches!(ch, '）' | '。' | '，' | '`' | '"' | '<' | '>')
                        || (!is_url && matches!(ch, ')' | '\'' | ']'))
                        || (is_url && previous == Some('\'') && ch == '\'')
                })
                .unwrap_or(rest.len());
            if !is_url {
                let path = rest[..end].trim_end_matches([',', '.', ';']);
                let concrete = if drive {
                    path.len() > 3
                } else if unc {
                    path[2..].split_once('\\').is_some_and(|(host, tail)| {
                        !host.is_empty()
                            && !matches!(host, "." | "?")
                            && !host.contains('/')
                            && !tail.is_empty()
                            && !tail.starts_with(['\\', '/'])
                    })
                } else {
                    posix_root.is_some_and(|root| {
                        path.strip_prefix(root)
                            .is_some_and(|tail| !tail.is_empty() && !tail.starts_with('/'))
                    })
                };
                if concrete && !signals.iter().any(|signal| signal == path) {
                    signals.push(path.to_string());
                    if signals.len() == 3 {
                        break;
                    }
                }
            }
            offset += end;
        } else {
            offset += current.len_utf8();
        }
    }
    signals
}

/// Resolve the target OpenViking resource and memory URIs for a given working directory.
/// Precedence:
/// 1. Project-local `RESOURCE_POLICY.md` (`resource_uri: viking://...`)
/// 2. Explicit `routing.workspace_mappings`
/// 3. Git remote repository auto-detection (`projects/<repo>/`)
/// 4. Fallback to `routing.inbox_uri`
pub fn resolve_route(policy: &PolicyConfig, cwd: &Path) -> ResolvedRoute {
    resolve_route_for_agent(policy, cwd, None)
}

/// Resolve route with optional per-agent private namespace isolation (`viking://agent/{id}/memories/`).
pub fn resolve_route_for_agent(
    policy: &PolicyConfig,
    cwd: &Path,
    agent: Option<AgentId>,
) -> ResolvedRoute {
    let agent_private = if policy.routing.isolate_agent_namespaces {
        agent.map(|a| format!("viking://agent/{}/memories/", a.as_str()))
    } else {
        None
    };

    // 1. Check project RESOURCE_POLICY.md
    if policy.routing.respect_project_policy_file {
        if let Some((uri, slug)) = read_project_policy_uri(cwd) {
            return ResolvedRoute {
                target_resource_uri: with_trailing_slash(&uri),
                target_memory_uri: USER_MEMORIES_URI.to_string(),
                agent_private_memory_uri: agent_private,
                matched_source: RouteMatchSource::ProjectPolicyFile,
                is_fallback_inbox: false,
                project_slug: slug,
            };
        }
    }

    // 2. Manual workspace mappings
    let paths = PlatformPaths::detect();
    let canonical_cwd = fs::canonicalize(cwd).unwrap_or_else(|_| cwd.to_path_buf());
    for mapping in &policy.routing.workspace_mappings {
        let expanded = paths
            .as_ref()
            .map(|p| p.expand_tilde(&mapping.local_path))
            .unwrap_or_else(|| mapping.local_path.clone());
        let canonical_map = fs::canonicalize(&expanded).unwrap_or(expanded);
        if canonical_cwd.starts_with(&canonical_map) {
            let slug = resource_uri_slug(&mapping.resource_uri).or_else(|| {
                canonical_map
                    .file_name()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_string())
            });
            return ResolvedRoute {
                target_resource_uri: with_trailing_slash(&mapping.resource_uri),
                target_memory_uri: USER_MEMORIES_URI.to_string(),
                agent_private_memory_uri: agent_private,
                matched_source: RouteMatchSource::ManualMapping,
                is_fallback_inbox: false,
                project_slug: slug,
            };
        }
    }

    // 3. Auto-detect Git repository remote
    if policy.routing.auto_map_git_repo {
        if let Some(repo_slug) = detect_git_repo_slug(cwd) {
            let prefix = policy.global.default_visibility.resources_prefix();
            return ResolvedRoute {
                target_resource_uri: format!("{}/projects/{}/", prefix, repo_slug),
                target_memory_uri: USER_MEMORIES_URI.to_string(),
                agent_private_memory_uri: agent_private,
                matched_source: RouteMatchSource::GitRemoteAuto,
                is_fallback_inbox: false,
                project_slug: Some(repo_slug),
            };
        }
    }

    // 4. Fallback to inbox
    ResolvedRoute {
        target_resource_uri: with_trailing_slash(&policy.routing.inbox_uri),
        target_memory_uri: USER_MEMORIES_URI.to_string(),
        agent_private_memory_uri: agent_private,
        matched_source: RouteMatchSource::InboxFallback,
        is_fallback_inbox: true,
        project_slug: None,
    }
}

fn with_trailing_slash(uri: &str) -> String {
    let uri = uri.trim();
    if uri.is_empty() || uri == "viking://" {
        return uri.to_string();
    }
    format!("{}/", uri.trim_end_matches('/'))
}

/// Check whether a URI is owned by another agent when namespace isolation is enabled.
pub fn is_foreign_agent_private_uri(policy: &PolicyConfig, caller: AgentId, uri: &str) -> bool {
    if !policy.routing.isolate_agent_namespaces {
        return false;
    }
    let Some(path) = uri.trim().strip_prefix("viking://") else {
        return false;
    };
    let mut segments = Vec::new();
    let path = path.split(['?', '#']).next().unwrap_or_default();
    for segment in path.split(['/', '\\']) {
        match segment {
            "" | "." => {}
            ".." => {
                segments.pop();
            }
            _ => segments.push(segment),
        }
    }
    let owner = match segments.as_slice() {
        ["agent", owner, ..] => owner,
        ["memories" | "resources", "agents", owner, ..]
        | ["~" | "user", "memories" | "resources", "agents", owner, ..]
        | ["user", _, "memories" | "resources", "agents", owner, ..] => owner,
        _ => return false,
    };
    AgentId::parse_str(owner).is_some_and(|owner| owner != caller)
}

/// Check if a file path or URI matches any user-protected rule glob (e.g., `CLAUDE.md`, `AGENTS.md`).
pub fn is_protected_rule_path(policy: &PolicyConfig, candidate: &str) -> bool {
    let mut builder = GlobSetBuilder::new();
    for pattern in &policy.routing.protected_rule_globs {
        if let Ok(glob) = Glob::new(pattern) {
            builder.add(glob);
        }
    }
    let Ok(set) = builder.build() else {
        return false;
    };
    let normalized = candidate
        .trim_start_matches("viking://")
        .trim_start_matches("~/")
        .replace('\\', "/");
    let normalized = normalized.trim_end_matches('/');
    set.is_match(normalized)
        || normalized.match_indices('/').any(|(index, _)| set.is_match(&normalized[index + 1..]))
}

fn resource_uri_slug(uri: &str) -> Option<String> {
    uri.trim()
        .trim_end_matches('/')
        .strip_prefix("viking://")
        .and_then(|rest| rest.rsplit('/').next())
        .filter(|segment| !segment.is_empty())
        .map(str::to_owned)
}

fn read_project_policy_uri(cwd: &Path) -> Option<(String, Option<String>)> {
    for dir in cwd.ancestors().take(6) {
        if let Ok(text) = fs::read_to_string(dir.join("RESOURCE_POLICY.md")) {
            if let Some(found) = text.lines().find_map(|line| {
                let rest = line.trim().strip_prefix("resource_uri:")?;
                let uri = rest.trim().trim_matches('"').trim_matches('\'');
                if !uri.starts_with("viking://") {
                    return None;
                }
                let slug = resource_uri_slug(uri);
                Some((uri.to_owned(), slug))
            }) {
                return Some(found);
            }
        }
        if dir.join(".git").exists() {
            break;
        }
    }
    None
}

fn detect_git_repo_slug(cwd: &Path) -> Option<String> {
    let out = silent_command("git")
        .args(["-C", &cwd.to_string_lossy(), "remote", "get-url", "origin"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let remote = String::from_utf8_lossy(&out.stdout).trim().to_string();
    project_identity(&remote)
}

/// Normalize common Git HTTPS/SSH remotes without retaining credentials.
pub fn project_identity(remote: &str) -> Option<String> {
    let raw = remote.trim().trim_end_matches('/').trim_end_matches(".git");
    let (host, path) = if let Some((_, rest)) = raw.split_once("://") {
        rest.split_once('/')?
    } else {
        raw.split_once(':')?
    };
    let host = host.rsplit('@').next()?.to_ascii_lowercase();
    if host.is_empty() || path.is_empty() {
        return None;
    }
    let canonical = format!("{host}/{}", path.trim_matches('/'));
    let slug = parse_repo_slug(raw)?;
    Some(format!("{slug}__{}", &sha256_hex(&canonical)[..12]))
}

/// The mapped resource root defines a shared project peer, independent of the agent.
pub fn project_peer(route: &ResolvedRoute) -> Option<String> {
    if route.is_fallback_inbox || route.target_resource_uri.is_empty() {
        return None;
    }
    Some(format!("project-{}", &sha256_hex(route.target_resource_uri.trim_end_matches('/'))[..24]))
}

pub fn parse_repo_slug(remote: &str) -> Option<String> {
    let trimmed = remote.trim().trim_end_matches('/').trim_end_matches(".git");
    let last = trimmed.rsplit(['/', ':']).next()?;
    let clean: String = last
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    if clean.is_empty() {
        None
    } else {
        Some(clean)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_dated_event_paths() {
        assert_eq!(
            event_path_date_timestamp("viking://~/memories/events/2020/01/10/old.md"),
            Some(1_578_614_400)
        );
        for path in ["2026/02/29/event.md", "2020/1/10/event.md", "2020/13/10/event.md",
            "2020/01/00/event.md", "020/01/10/event.md", "2020/01/10"] {
            assert_eq!(event_path_date_timestamp(&format!("viking://~/memories/events/{path}")), None);
        }
        assert_eq!(event_path_date_timestamp("viking://~/memories/not-events/2020/01/10/old.md"), None);
    }

    #[test]
    fn detects_explicit_query_environments() {
        for (query, env) in [
            ("deploy to PROD?", Some("prod")), ("production logs", Some("prod")),
            ("生产环境", Some("prod")), ("线上环境", Some("prod")),
            ("pre", Some("pre")), ("PREPROD or 预发", Some("pre")),
            ("FAT or UAT", Some("fat")), ("测试环境 env-5148", Some("fat")),
            ("check env-9.", Some("fat")), ("开发环境 or dev", Some("dev")),
            ("本机环境 or local", Some("local")), ("FAT vs prod", None),
            ("Compare FAT and dev", None), ("pre vs local", None),
            ("生产环境与预发对比", None), ("production vs dev", None),
            ("prod vs env-5148", None), ("product preview developer localhost foo_prod env-9x", None),
        ] {
            assert_eq!(detect_query_env(query), env, "{query}");
        }
    }

    #[test]
    fn project_policy_resolves_from_ancestors() {
        let workspace = tempdir().unwrap();
        let root = workspace.path();
        let nested = root.join("repo/src/a/b/c");
        fs::create_dir_all(&nested).unwrap();
        fs::write(root.join("RESOURCE_POLICY.md"), "resource_uri: 'viking://~/resources/projects/workspace/'").unwrap();
        fs::write(nested.join("RESOURCE_POLICY.md"), "resource_uri: invalid").unwrap();
        let policy = PolicyConfig::default();
        let route = resolve_route(&policy, &nested);
        assert_eq!(route.project_slug.as_deref(), Some("workspace"));
        assert_eq!(route.matched_source, RouteMatchSource::ProjectPolicyFile);
        assert_eq!(project_peer(&route), project_peer(&resolve_route(&policy, root)));
        assert!(read_project_policy_uri(&nested.join("too-deep")).is_none());
        fs::write(nested.join("RESOURCE_POLICY.md"), "resource_uri: viking://~/resources/projects/child").unwrap();
        assert_eq!(resolve_route(&policy, &nested).project_slug.as_deref(), Some("child"));

        // Stop ancestor walk at an inner Git repository root so outer policy cannot hijack it.
        let inner_repo = root.join("independent/sub");
        fs::create_dir_all(root.join("independent/.git")).unwrap();
        fs::create_dir_all(&inner_repo).unwrap();
        assert!(read_project_policy_uri(&inner_repo).is_none());

        // Two checkouts mapped to the same resource_uri must derive the same project_slug.
        let checkout_a = root.join("checkout-a");
        let checkout_b = root.join("checkout-b");
        fs::create_dir_all(&checkout_a).unwrap();
        fs::create_dir_all(&checkout_b).unwrap();
        let mut mapped_policy = PolicyConfig::default();
        mapped_policy.routing.respect_project_policy_file = false;
        mapped_policy.routing.workspace_mappings = vec![
            crate::policy::model::WorkspaceMapping {
                local_path: checkout_a.to_string_lossy().into_owned(),
                resource_uri: "viking://resources/projects/shared-app/".into(),
                visibility: crate::policy::model::VisibilityScope::Shared,
            },
            crate::policy::model::WorkspaceMapping {
                local_path: checkout_b.to_string_lossy().into_owned(),
                resource_uri: "viking://resources/projects/shared-app/".into(),
                visibility: crate::policy::model::VisibilityScope::Shared,
            },
        ];
        let route_a = resolve_route(&mapped_policy, &checkout_a);
        let route_b = resolve_route(&mapped_policy, &checkout_b);
        assert_eq!(route_a.project_slug.as_deref(), Some("shared-app"));
        assert_eq!(route_b.project_slug.as_deref(), Some("shared-app"));
    }

    #[test]
    fn detects_machine_local_paths_in_markdown() {
        assert_eq!(
            detect_local_path_signals(r"运维经验沉淀到本机 Markdown 手册（C:\Users\wangshaoyu\docker-hqif-runbook.md），方便下次或其他 agent 快速接手。"),
            [r"C:\Users\wangshaoyu\docker-hqif-runbook.md"]
        );
        assert_eq!(
            detect_local_path_signals(r"`/Users/alice/runbooks/deploy.md`, /home/bob/notes.md; \\wsl.localhost\Ubuntu\home\bob\a.md."),
            ["/Users/alice/runbooks/deploy.md", "/home/bob/notes.md", r"\\wsl.localhost\Ubuntu\home\bob\a.md"]
        );
        assert_eq!(
            detect_local_path_signals(r"路径：D:/work/foo.md (\\server\share) \\wsl$\Ubuntu\etc\hosts"),
            ["D:/work/foo.md", r"\\server\share", r"\\wsl$\Ubuntu\etc\hosts"]
        );
        assert_eq!(
            detect_local_path_signals("/etc/hosts /var/log /opt/tools /mnt/d"),
            ["/etc/hosts", "/var/log", "/opt/tools"]
        );
        assert_eq!(
            detect_local_path_signals("/mnt/d, /mnt/d; /etc/hosts /home/bob /opt/tools"),
            ["/mnt/d", "/etc/hosts", "/home/bob"]
        );
    }

    #[test]
    fn ignores_urls_frontmatter_and_incomplete_paths() {
        for content in [
            "viking://~/memories/preferences/git.md",
            "[note](viking://~/home/docs) <https://example.com/home/docs>",
            "HTTP://example.com/?file=C:/work/foo.md ftp:///home/docs",
            "https://example.com/archive(v2)/home/docs 'https://example.com/opt/tools'",
            "Always use Conventional Commits",
            r"wordC:\work 机器D:/work abc/home/bob C:\ D:/ /Users/ \\server\",
            "---\r\nlocal: C:\\work\\notes.md\r\nroot: /etc/hosts\r\n---\r\nClean body",
        ] {
            assert!(detect_local_path_signals(content).is_empty(), "{content}");
        }
        assert_eq!(
            detect_local_path_signals("[runbook](file:///home/alice/runbook.md)"),
            ["/home/alice/runbook.md"]
        );
        assert_eq!(
            detect_local_path_signals("[win](file:///C:/Users/alice/runbook.md)"),
            ["C:/Users/alice/runbook.md"]
        );
    }

    #[test]
    fn exact_user_memory_category_matches_directory_only() {
        assert_eq!(
            user_memory_category("viking://~/memories/preferences/ops.md"),
            Some(MemoryCategory::Preferences)
        );
        assert_eq!(
            user_memory_category("viking://user/alice/memories/profile/bio.md"),
            Some(MemoryCategory::Profile)
        );
        assert_eq!(
            user_memory_category("viking://user/alice/memories/profile.md"),
            Some(MemoryCategory::Profile)
        );
        assert_eq!(
            user_memory_category("viking://~/memories/profile.md"),
            Some(MemoryCategory::Profile)
        );
        assert_eq!(
            user_memory_category("viking://~/memories/cases/profile-sync.md"),
            Some(MemoryCategory::Cases)
        );
        assert_eq!(
            user_memory_category("viking://resources/projects/profile/runbook.md"),
            None
        );
        assert_eq!(
            user_memory_category("viking://agent/codex/memories/preferences/local.md"),
            None
        );
    }

    #[test]
    fn stable_project_identity() {
        let a = project_identity("git@github.com:team/payment.git").unwrap();
        assert_eq!(Some(a.clone()), project_identity("https://github.com/team/payment"));
        assert_eq!(Some(a.clone()), project_identity("ssh://git@github.com/team/payment.git"));
        assert_ne!(Some(a.clone()), project_identity("https://github.com/other/payment"));
        assert_ne!(Some(a), project_identity("https://gitlab.example/team/payment"));
    }

    #[test]
    fn test_foreign_agent_private_uri() {
        let mut policy = PolicyConfig::default();
        for uri in [
            "viking://agent/claude-code/memories/note.md",
            "viking://~/memories/agents/claude-code/",
            "viking://~/resources/agents/claude-code",
            "viking://user/alice/memories/agents/claude-code/note.md",
            "viking://~/resources/projects/../agents//claude-code/note.md",
        ] {
            assert!(is_foreign_agent_private_uri(&policy, AgentId::Codex, uri));
            assert!(!is_foreign_agent_private_uri(&policy, AgentId::ClaudeCode, uri));
        }
        for uri in [
            "viking://agent/skills/llm-wiki",
            "viking://~/memories/agents/unknown/note.md",
            "viking://resources/projects/demo/agents/claude-code/note.md",
            "viking://~/memories/agents/codex/note.md",
        ] {
            assert!(!is_foreign_agent_private_uri(&policy, AgentId::Codex, uri));
        }
        policy.routing.isolate_agent_namespaces = false;
        assert!(!is_foreign_agent_private_uri(
            &policy,
            AgentId::Codex,
            "viking://agent/claude-code/memories/"
        ));
    }

    #[test]
    fn test_parse_repo_slug() {
        assert_eq!(
            parse_repo_slug("git@github.com:org/OpenViking-Desktop.git").as_deref(),
            Some("openviking-desktop")
        );
        assert_eq!(
            parse_repo_slug("https://github.com/volcengine/OpenViking/").as_deref(),
            Some("openviking")
        );
        assert_eq!(
            parse_repo_slug("https://github.com/volcengine/OpenViking").as_deref(),
            Some("openviking")
        );
    }

    #[test]
    fn test_protected_rule_globs() {
        let policy = PolicyConfig::default();
        assert!(is_protected_rule_path(&policy, "CLAUDE.md"));
        assert!(is_protected_rule_path(
            &policy,
            "viking://resources/projects/demo/CLAUDE.md"
        ));
        assert!(is_protected_rule_path(
            &policy,
            "viking://resources/projects/demo/CLAUDE.md/"
        ));
        assert!(is_protected_rule_path(&policy, "viking://resources/projects/foo/CLAUDE.md"));
        assert!(is_protected_rule_path(&policy, "AGENTS.md"));
        assert!(is_protected_rule_path(
            &policy,
            "viking://resources/projects/demo/.agents/rules/foo.md"
        ));
        assert!(!is_protected_rule_path(
            &policy,
            "viking://resources/projects/demo/other.agents/rules/foo.md"
        ));
        assert!(!is_protected_rule_path(
            &policy,
            "viking://user/memories/preferences/git.md"
        ));
        assert!(!is_protected_rule_path(&policy, "viking://~/memories/preferences/style.md"));
    }

    #[test]
    fn test_project_policy_file_precedence() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("RESOURCE_POLICY.md"),
            "---\nresource_uri: viking://resources/projects/custom-app\n---\n",
        )
        .unwrap();
        let policy = PolicyConfig::default();
        let route = resolve_route_for_agent(&policy, dir.path(), Some(AgentId::Codex));
        assert_eq!(route.matched_source, RouteMatchSource::ProjectPolicyFile);
        assert_eq!(route.target_resource_uri, "viking://resources/projects/custom-app/");
        assert_eq!(
            route.agent_private_memory_uri.as_deref(),
            Some("viking://agent/codex/memories/")
        );
        assert_eq!(route.target_memory_uri, USER_MEMORIES_URI);
        let other = resolve_route_for_agent(&policy, dir.path(), Some(AgentId::ClaudeCode));
        assert_eq!(project_peer(&route), project_peer(&other));
        assert!(!route.is_fallback_inbox);
    }
}
