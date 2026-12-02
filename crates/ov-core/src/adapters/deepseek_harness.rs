use super::claude_code::{lock_configs, write_configs, ConfigFile};
use crate::adapters::{AgentAdapter, AgentStatus, ConnectOptions};
use crate::platform::{probe_cli_version, PlatformPaths};
use crate::policy::model::AgentId;
use serde_json::Value;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

pub struct DeepseekHarnessAdapter;

const YAML_START: &str = "# openviking-desktop:start";
const YAML_END: &str = "# openviking-desktop:end";
const MD_START: &str = "<!-- openviking-desktop:start -->";
const MD_END: &str = "<!-- openviking-desktop:end -->";

const INSTRUCTIONS_BLOCK: &str = "\
<!-- openviking-desktop:start -->
## OpenViking Shared Memory Protocol
Before starting complex tasks, call `mcp__openviking__recall` (always pass `cwd` set to the active session working directory) to retrieve relevant user preferences, past decisions, and project context. After completing a milestone, preference update, or architectural decision, call `mcp__openviking__remember` (always pass `cwd` set to the active session working directory; choose `category` accurately; keep machine-local paths out of `preferences` and `profile`) to persist durable takeaways across sessions and agents.
<!-- openviking-desktop:end -->";

impl DeepseekHarnessAdapter {
    /// Respect `$DSH_HOME` if set (including `~` expansion); otherwise default to `~/.dsh`.
    /// Shared by DeepSeek Harness Desktop App, Web, TUI, and Headless CLI profiles.
    fn dsh_home(paths: &PlatformPaths) -> PathBuf {
        Self::resolve_dsh_home(paths, env::var("DSH_HOME").ok().as_deref())
    }

    fn resolve_dsh_home(paths: &PlatformPaths, env_override: Option<&str>) -> PathBuf {
        if let Some(trimmed) = env_override.map(str::trim).filter(|s| !s.is_empty()) {
            return paths.expand_tilde(Path::new(trimmed));
        }
        paths.home.join(".dsh")
    }

    fn patch_path(home: &Path) -> PathBuf {
        home.join("cordis.patch.yml")
    }

    fn instructions_path(home: &Path) -> PathBuf {
        home.join("AGENTS.md")
    }

    fn detect_desktop_surface(paths: &PlatformPaths, home: &Path) -> Option<PathBuf> {
        #[cfg(target_os = "macos")]
        {
            for app in [
                PathBuf::from("/Applications/DeepSeek Harness.app"),
                paths.home.join("Applications/DeepSeek Harness.app"),
                paths
                    .home
                    .join("Library/Application Support/@deepseek-ai/dsh-desktop"),
            ] {
                if app.exists() {
                    return Some(app);
                }
            }
        }
        #[cfg(target_os = "windows")]
        {
            let _ = paths;
            if let Ok(local) = env::var("LOCALAPPDATA") {
                for rel in [
                    "Programs\\DeepSeek Harness\\DeepSeek Harness.exe",
                    "@deepseek-aidsh-desktop-updater",
                ] {
                    let p = PathBuf::from(&local).join(rel);
                    if p.exists() {
                        return Some(p);
                    }
                }
            }
            let prog_files = PathBuf::from("C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe");
            if prog_files.exists() {
                return Some(prog_files);
            }
            if let Ok(roaming) = env::var("APPDATA") {
                let p = PathBuf::from(&roaming).join("@deepseek-ai\\dsh-desktop");
                if p.exists() {
                    return Some(p);
                }
            }
        }
        #[cfg(target_os = "linux")]
        {
            let p = paths.home.join(".config/@deepseek-ai/dsh-desktop");
            if p.exists() {
                return Some(p);
            }
        }
        let desktop_profile = home.join("profiles").join("desktop");
        desktop_profile.exists().then_some(desktop_profile)
    }

    fn detect_runtime_version(home: &Path) -> Option<String> {
        let raw = fs::read_to_string(
            home.join("dsh-runtimes")
                .join("dsh-primary-runtime")
                .join("runtime.json"),
        )
        .ok()?;
        let parsed: Value = serde_json::from_str(&raw).ok()?;
        parsed
            .get("desktopVersion")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_owned)
    }

    fn is_connected(home: &Path) -> bool {
        let patch_ok = fs::read_to_string(Self::patch_path(home))
            .ok()
            .and_then(|raw| extract_managed_block(&raw, YAML_START, YAML_END).ok().flatten())
            .is_some_and(|block| block.contains("id: openviking-mcp"));
        let md_ok = fs::read_to_string(Self::instructions_path(home))
            .ok()
            .and_then(|raw| extract_managed_block(&raw, MD_START, MD_END).ok().flatten())
            .is_some();
        patch_ok && md_ok
    }

    fn edit_configs(home: &Path, bridge: Option<&str>) -> Result<(), String> {
        let _lock = lock_configs()?;
        let (patch_target, patch_is_symlink) = resolve_editable_target(Self::patch_path(home))?;
        let (md_target, md_is_symlink) = resolve_editable_target(Self::instructions_path(home))?;
        let patch = ConfigFile::read(patch_target)?;
        let instructions = ConfigFile::read(md_target)?;
        if bridge.is_some() {
            ensure_no_unmanaged_openviking_mcp(home, &patch)?;
        }
        let mut patch_content = edit_patch_yaml(&patch, bridge)?;
        let mut instructions_content = edit_instructions_md(&instructions, bridge.is_some())?;
        if patch_is_symlink && patch_content.is_none() {
            patch_content = Some("[]\n".to_string());
        }
        if md_is_symlink && instructions_content.is_none() {
            instructions_content = Some(String::new());
        }
        write_configs(
            "deepseek-harness",
            &[
                (&patch, patch_content.as_deref()),
                (&instructions, instructions_content.as_deref()),
            ],
        )
    }
}

fn resolve_editable_target(path: PathBuf) -> Result<(PathBuf, bool), String> {
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_symlink() => fs::canonicalize(&path)
            .map(|target| (target, true))
            .map_err(|e| format!("Refusing to overwrite dangling symlink {}: {e}", path.display())),
        Ok(_) => Ok((path, false)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok((path, false)),
        Err(e) => Err(format!("Failed to inspect {}: {e}", path.display())),
    }
}

fn has_unmanaged_patch_openviking(raw: &str) -> bool {
    let normalized = raw.replace("\r\n", "\n");
    let stripped = strip_managed_block(&normalized, YAML_START, YAML_END)
        .map(|(s, _)| s)
        .unwrap_or(normalized);
    stripped.lines().any(|line| {
        let trimmed = line.trim();
        let Some(rest) = trimmed.strip_prefix("serverName:") else {
            return false;
        };
        let value = rest
            .split('#')
            .next()
            .unwrap_or_default()
            .trim()
            .trim_matches('"')
            .trim_matches('\'');
        value.eq_ignore_ascii_case("openviking")
    })
}

fn has_enabled_settings_openviking(raw: &str) -> bool {
    let mut in_mcp_manager = false;
    let mut in_servers = false;
    let mut servers_indent = 0usize;
    let mut in_openviking = false;
    let mut openviking_indent = 0usize;
    let mut found = false;
    let mut disabled = false;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let indent = line.len() - line.trim_start().len();
        if indent == 0 {
            in_mcp_manager = trimmed == "mcp-manager:" || trimmed.starts_with("mcp-manager:");
            in_servers = false;
            in_openviking = false;
            continue;
        }
        if !in_mcp_manager {
            continue;
        }
        if in_openviking && indent <= openviking_indent {
            in_openviking = false;
        }
        if in_servers && indent <= servers_indent {
            in_servers = false;
            in_openviking = false;
        }
        if !in_servers && trimmed.starts_with("servers:") {
            in_servers = true;
            servers_indent = indent;
            continue;
        }
        if in_servers && !in_openviking {
            let key = trimmed.split(':').next().unwrap_or_default().trim().trim_matches('"').trim_matches('\'');
            if key.eq_ignore_ascii_case("openviking") && trimmed.contains(':') {
                in_openviking = true;
                openviking_indent = indent;
                found = true;
                disabled = false;
            }
            continue;
        }
        if in_openviking {
            if let Some(rest) = trimmed.strip_prefix("enabled:") {
                let val = rest.split('#').next().unwrap_or_default().trim();
                if val.eq_ignore_ascii_case("false") {
                    disabled = true;
                }
            }
        }
    }
    found && !disabled
}

fn ensure_no_unmanaged_openviking_mcp(home: &Path, patch: &ConfigFile) -> Result<(), String> {
    if let Some(raw) = patch.original.as_deref() {
        if has_unmanaged_patch_openviking(raw) {
            return Err(format!(
                "Detected an existing unmanaged 'openviking' MCP server in {}. Remove or rename it before connecting via OpenViking Desktop.",
                patch.path.display()
            ));
        }
    }
    let settings = home.join("settings.yaml");
    if let Ok(raw) = fs::read_to_string(&settings) {
        if has_enabled_settings_openviking(&raw) {
            return Err(format!(
                "Detected an enabled 'openviking' MCP server in {}. Disable or remove it in DeepSeek Settings before connecting via OpenViking Desktop.",
                settings.display()
            ));
        }
    }
    if let Ok(entries) = fs::read_dir(home.join("profiles")) {
        for entry in entries.flatten() {
            let profile_patch = entry.path().join("cordis.patch.yml");
            if let Ok(raw) = fs::read_to_string(&profile_patch) {
                if has_unmanaged_patch_openviking(&raw) {
                    return Err(format!(
                        "Detected an existing unmanaged 'openviking' MCP server in {}. Remove it before connecting via OpenViking Desktop.",
                        profile_patch.display()
                    ));
                }
            }
        }
    }
    Ok(())
}

fn render_mcp_patch_block(bridge: &str) -> Result<String, String> {
    let command = serde_json::to_string(bridge).map_err(|e| e.to_string())?;
    Ok(format!(
        "{YAML_START}\n\
         - insert:\n\
         \x20\x20\x20\x20- id: openviking-mcp\n\
         \x20\x20\x20\x20\x20\x20name: \"@deepseek-ai/dsh-mcp-client\"\n\
         \x20\x20\x20\x20\x20\x20config:\n\
         \x20\x20\x20\x20\x20\x20\x20\x20serverName: \"openviking\"\n\
         \x20\x20\x20\x20\x20\x20\x20\x20transport: \"stdio\"\n\
         \x20\x20\x20\x20\x20\x20\x20\x20command: {command}\n\
         \x20\x20\x20\x20\x20\x20\x20\x20args:\n\
         \x20\x20\x20\x20\x20\x20\x20\x20\x20\x20- \"mcp\"\n\
         \x20\x20\x20\x20\x20\x20\x20\x20\x20\x20- \"--agent\"\n\
         \x20\x20\x20\x20\x20\x20\x20\x20\x20\x20- \"deepseek-harness\"\n\
         {YAML_END}"
    ))
}

fn strip_managed_block(
    raw: &str,
    start_marker: &str,
    end_marker: &str,
) -> Result<(String, bool), &'static str> {
    let lines: Vec<&str> = raw.lines().collect();
    let starts: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter_map(|(i, line)| (line.trim() == start_marker).then_some(i))
        .collect();
    let ends: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter_map(|(i, line)| (line.trim() == end_marker).then_some(i))
        .collect();
    match (starts.as_slice(), ends.as_slice()) {
        ([], []) => Ok((raw.to_string(), false)),
        ([s], [e]) if s < e => {
            let mut kept = Vec::with_capacity(lines.len().saturating_sub(e - s + 1));
            kept.extend_from_slice(&lines[..*s]);
            kept.extend_from_slice(&lines[e + 1..]);
            Ok((kept.join("\n"), true))
        }
        _ => Err("unterminated or duplicate openviking-desktop managed block"),
    }
}

fn extract_managed_block(
    raw: &str,
    start_marker: &str,
    end_marker: &str,
) -> Result<Option<String>, &'static str> {
    let lines: Vec<&str> = raw.lines().collect();
    let starts: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter_map(|(i, line)| (line.trim() == start_marker).then_some(i))
        .collect();
    let ends: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter_map(|(i, line)| (line.trim() == end_marker).then_some(i))
        .collect();
    match (starts.as_slice(), ends.as_slice()) {
        ([], []) => Ok(None),
        ([s], [e]) if s < e => Ok(Some(lines[*s..=*e].join("\n"))),
        _ => Err("unterminated or duplicate openviking-desktop managed block"),
    }
}

pub(super) fn edit_patch_yaml(file: &ConfigFile, bridge: Option<&str>) -> Result<Option<String>, String> {
    let original = file.original.as_deref().unwrap_or_default();
    let normalized = original.replace("\r\n", "\n");
    let (stripped, had_block) =
        strip_managed_block(&normalized, YAML_START, YAML_END).map_err(|e| file.invalid(e))?;

    let mut has_sequence_items = false;
    let mut has_comments = false;
    let mut kept_lines = Vec::new();
    let mut trailer_lines = Vec::new();
    let mut seen_doc_end = false;
    for line in stripped.lines() {
        let trimmed = line.trim();
        if seen_doc_end {
            if !trimmed.is_empty() && !trimmed.starts_with('#') {
                return Err(file.invalid("multiple YAML documents in cordis.patch.yml are not supported"));
            }
            trailer_lines.push(line);
            continue;
        }
        if trimmed == "..." {
            seen_doc_end = true;
            trailer_lines.push(line);
            continue;
        }
        if trimmed.is_empty() {
            kept_lines.push(line);
            continue;
        }
        if trimmed.starts_with('#') {
            has_comments = true;
            kept_lines.push(line);
            continue;
        }
        if !has_sequence_items && trimmed == "[]" {
            continue;
        }
        if trimmed == "---" && !has_sequence_items {
            kept_lines.push(line);
            continue;
        }
        if !has_sequence_items {
            if !trimmed.starts_with('-') {
                return Err(file.invalid("cordis.patch.yml must be a top-level YAML sequence"));
            }
            has_sequence_items = true;
        }
        kept_lines.push(line);
    }

    let cleaned = kept_lines.join("\n");
    let cleaned = cleaned.trim_end();
    let trailer = trailer_lines.join("\n");
    let trailer = trailer.trim_end();
    let with_trailer = |body: &str| {
        if trailer.is_empty() {
            format!("{body}\n")
        } else {
            format!("{body}\n{trailer}\n")
        }
    };

    if let Some(bridge) = bridge {
        let block = render_mcp_patch_block(bridge)?;
        let body = if cleaned.is_empty() {
            block
        } else {
            format!("{cleaned}\n{block}")
        };
        Ok(Some(with_trailer(&body)))
    } else if !had_block {
        Ok(file.original.clone())
    } else if has_sequence_items {
        Ok(Some(with_trailer(cleaned)))
    } else if has_comments || !trailer.is_empty() {
        let body = if cleaned.is_empty() {
            "[]".to_string()
        } else {
            format!("{cleaned}\n[]")
        };
        Ok(Some(with_trailer(&body)))
    } else {
        Ok(None)
    }
}

fn edit_instructions_md(file: &ConfigFile, enable: bool) -> Result<Option<String>, String> {
    let original = file.original.as_deref().unwrap_or_default();
    let normalized = original.replace("\r\n", "\n");
    let (stripped, had_block) =
        strip_managed_block(&normalized, MD_START, MD_END).map_err(|e| file.invalid(e))?;
    let trimmed = stripped.trim_end();

    if enable {
        let next = if trimmed.is_empty() {
            format!("{INSTRUCTIONS_BLOCK}\n")
        } else {
            format!("{trimmed}\n\n{INSTRUCTIONS_BLOCK}\n")
        };
        Ok(Some(next))
    } else if !had_block {
        Ok(file.original.clone())
    } else if trimmed.is_empty() {
        Ok(None)
    } else {
        Ok(Some(format!("{trimmed}\n")))
    }
}

impl AgentAdapter for DeepseekHarnessAdapter {
    fn id(&self) -> AgentId {
        AgentId::DeepseekHarness
    }

    fn detect(&self, paths: &PlatformPaths) -> AgentStatus {
        let home = Self::dsh_home(paths);
        let cli_bin = paths.resolve_binary("dsh");
        let desktop_surface = Self::detect_desktop_surface(paths, &home);
        let dir_exists = home.exists();
        let installed = cli_bin.is_some() || desktop_surface.is_some() || dir_exists;
        let version = cli_bin
            .as_deref()
            .and_then(probe_cli_version)
            .or_else(|| Self::detect_runtime_version(&home));
        let connected = Self::is_connected(&home);

        let mut detected_surfaces = Vec::new();
        if desktop_surface.is_some() {
            detected_surfaces.push("Desktop App".to_string());
        }
        if cli_bin.is_some() {
            detected_surfaces.push("CLI".to_string());
        }
        if detected_surfaces.is_empty() && dir_exists {
            detected_surfaces.push("Desktop / CLI".to_string());
        }

        AgentStatus {
            id: AgentId::DeepseekHarness.as_str().to_string(),
            agent_id: AgentId::DeepseekHarness,
            name: "DeepSeek Harness (dsh)".to_string(),
            integration_mode: "MCP + Global Instructions (cordis.patch.yml + AGENTS.md)".to_string(),
            installed,
            connected,
            detected_surfaces,
            binary_path: cli_bin.or_else(|| {
                desktop_surface.filter(|p| {
                    p.is_file() || p.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
                })
            }),
            config_path: Some(Self::patch_path(&home)),
            version,
            warning: Some(if connected {
                "已同步注入全局 $DSH_HOME/cordis.patch.yml（对 Desktop / Web / TUI / Headless 全部 profile 生效，MCP 工具名为 mcp__openviking__recall / remember）与全局 AGENTS.md。若桌面端已打开且未自动热重载，重启 DeepSeek Harness 即可生效。"
                    .to_string()
            } else {
                "接入后将向全局 $DSH_HOME/cordis.patch.yml 注入 @deepseek-ai/dsh-mcp-client（stdio）并写入全局 AGENTS.md 记忆协议，不覆盖 Settings 已有 MCP 与 Magpie 配置。"
                    .to_string()
            }),
            legacy_memory_files: self.scan_legacy_memories(paths),
        }
    }

    fn connect(&self, paths: &PlatformPaths, opts: &ConnectOptions) -> Result<AgentStatus, String> {
        let bridge = opts.bridge_binary.to_string_lossy();
        Self::edit_configs(&Self::dsh_home(paths), Some(&bridge))?;
        Ok(self.detect(paths))
    }

    fn disconnect(&self, paths: &PlatformPaths) -> Result<AgentStatus, String> {
        Self::edit_configs(&Self::dsh_home(paths), None)?;
        Ok(self.detect(paths))
    }

    fn scan_legacy_memories(&self, paths: &PlatformPaths) -> Vec<PathBuf> {
        let home = Self::dsh_home(paths);
        let mut files = Vec::new();
        for rel in ["CLAUDE.md", "MEMORY.md"] {
            let p = home.join(rel);
            if p.is_file() {
                files.push(p);
            }
        }
        let agents_md = Self::instructions_path(&home);
        if let Ok(raw) = fs::read_to_string(&agents_md) {
            if let Ok((user_only, _)) = strip_managed_block(&raw, MD_START, MD_END) {
                if !user_only.trim().is_empty() {
                    files.push(agents_md);
                }
            }
        }
        files
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn roundtrip_preserves_existing_patch_comments_js_tags_and_user_agents_md() {
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        let patch = DeepseekHarnessAdapter::patch_path(home);
        let agents_md = DeepseekHarnessAdapter::instructions_path(home);

        let existing_patch = "\
# User home patch
- insert:
    - id: custom-mcp
      name: \"@deepseek-ai/dsh-mcp-client\"
      config:
        serverName: \"custom\"
        transport: \"stdio\"
        command: \"npx\"
        env:
          TOKEN: !!js process.env.TOKEN
";
        let existing_md = "# My DSH Rules\nAlways run tests before merging.\n";
        fs::write(&patch, existing_patch).unwrap();
        fs::write(&agents_md, existing_md).unwrap();

        let bridge = r"C:\Users\alice\AppData\Local\ov-bridge.exe";
        for _ in 0..2 {
            DeepseekHarnessAdapter::edit_configs(home, Some(bridge)).unwrap();
        }
        assert!(DeepseekHarnessAdapter::is_connected(home));
        let connected_patch = fs::read_to_string(&patch).unwrap();
        assert!(connected_patch.contains("TOKEN: !!js process.env.TOKEN"));
        assert!(connected_patch.contains("id: openviking-mcp"));
        assert!(connected_patch.contains(r#"command: "C:\\Users\\alice\\AppData\\Local\\ov-bridge.exe""#));
        assert_eq!(connected_patch.matches(YAML_START).count(), 1);
        let connected_md = fs::read_to_string(&agents_md).unwrap();
        assert!(connected_md.contains("Always run tests before merging."));
        assert!(connected_md.contains("mcp__openviking__recall"));
        assert_eq!(connected_md.matches(MD_START).count(), 1);

        DeepseekHarnessAdapter::edit_configs(home, None).unwrap();
        assert!(!DeepseekHarnessAdapter::is_connected(home));
        assert_eq!(fs::read_to_string(&patch).unwrap(), existing_patch);
        assert_eq!(fs::read_to_string(&agents_md).unwrap(), existing_md);
    }

    #[test]
    fn handles_empty_array_patch_and_clean_uninstall() {
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        let patch = DeepseekHarnessAdapter::patch_path(home);
        let agents_md = DeepseekHarnessAdapter::instructions_path(home);

        fs::write(&patch, "# Empty patch\n[]\n").unwrap();
        DeepseekHarnessAdapter::edit_configs(home, Some("/usr/local/bin/ov-bridge")).unwrap();
        let connected = fs::read_to_string(&patch).unwrap();
        assert!(connected.starts_with("# Empty patch\n# openviking-desktop:start\n"));
        assert!(!connected.contains("\n[]\n"));
        assert!(DeepseekHarnessAdapter::is_connected(home));

        DeepseekHarnessAdapter::edit_configs(home, None).unwrap();
        assert!(!DeepseekHarnessAdapter::is_connected(home));
        assert_eq!(fs::read_to_string(&patch).unwrap(), "# Empty patch\n[]\n");
        assert!(!agents_md.exists());
    }

    #[test]
    fn rejects_invalid_non_sequence_patch_without_touching_agents_md() {
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        let patch = DeepseekHarnessAdapter::patch_path(home);
        let agents_md = DeepseekHarnessAdapter::instructions_path(home);

        fs::write(&patch, "not_a_sequence: true\n").unwrap();
        fs::write(&agents_md, "# Keep\n").unwrap();
        let err = DeepseekHarnessAdapter::edit_configs(home, Some("/test/ov-bridge")).unwrap_err();
        assert!(err.contains("YAML sequence"));
        assert_eq!(fs::read_to_string(&patch).unwrap(), "not_a_sequence: true\n");
        assert_eq!(fs::read_to_string(&agents_md).unwrap(), "# Keep\n");
    }

    #[test]
    fn inserts_before_yaml_doc_end_and_expands_tilde_dsh_home() {
        let tmp = tempdir().unwrap();
        let paths = PlatformPaths {
            home: tmp.path().to_path_buf(),
        };
        assert_eq!(
            DeepseekHarnessAdapter::resolve_dsh_home(&paths, Some("~/.dsh-work")),
            tmp.path().join(".dsh-work")
        );

        let home = tmp.path();
        let patch = DeepseekHarnessAdapter::patch_path(home);
        let original = "---\n- id: user\n...\n";
        fs::write(&patch, original).unwrap();
        DeepseekHarnessAdapter::edit_configs(home, Some("/usr/local/bin/ov-bridge")).unwrap();
        let connected = fs::read_to_string(&patch).unwrap();
        let block_pos = connected.find("id: openviking-mcp").unwrap();
        let end_pos = connected.find("\n...\n").unwrap();
        assert!(block_pos < end_pos, "Managed block must appear before YAML doc-end marker");

        DeepseekHarnessAdapter::edit_configs(home, None).unwrap();
        assert_eq!(fs::read_to_string(&patch).unwrap(), original);
    }

    #[test]
    fn detects_unmanaged_openviking_mcp_conflict_in_settings_and_profiles() {
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        fs::write(
            home.join("settings.yaml"),
            "mcp-manager:\n  servers:\n    openviking:\n      transport: stdio\n      command: old-ov\n",
        )
        .unwrap();
        let err = DeepseekHarnessAdapter::edit_configs(home, Some("/test/ov-bridge")).unwrap_err();
        assert!(err.contains("settings.yaml"));

        // Disabled entry in settings.yaml must not block connect.
        fs::write(
            home.join("settings.yaml"),
            "mcp-manager:\n  servers:\n    openviking:\n      enabled: false\n      transport: stdio\n      command: old-ov\n",
        )
        .unwrap();
        DeepseekHarnessAdapter::edit_configs(home, Some("/test/ov-bridge")).unwrap();
        assert!(DeepseekHarnessAdapter::is_connected(home));
        DeepseekHarnessAdapter::edit_configs(home, None).unwrap();

        // Unmanaged profile patch conflict must block connect.
        let desktop_dir = home.join("profiles/desktop");
        fs::create_dir_all(&desktop_dir).unwrap();
        fs::write(
            desktop_dir.join("cordis.patch.yml"),
            "- insert:\n    - id: manual-ov\n      name: \"@deepseek-ai/dsh-mcp-client\"\n      config:\n        serverName: \"openviking\"\n",
        )
        .unwrap();
        let err = DeepseekHarnessAdapter::edit_configs(home, Some("/test/ov-bridge")).unwrap_err();
        assert!(err.contains("cordis.patch.yml"));
    }
}
