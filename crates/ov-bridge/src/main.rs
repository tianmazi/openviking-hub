mod hook;
mod mcp;

use clap::{Parser, Subcommand};
use ov_core::ov_client::OvClient;
use ov_core::policy::model::AgentId;
use ov_core::policy::store::PolicyStore;

#[derive(Parser)]
#[command(
    name = "ov-bridge",
    version,
    about = "Cross-platform zero-dependency stdio MCP Server & lifecycle Hook runner for OpenViking Desktop"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Run a JSON-RPC 2.0 stdio MCP server exposing policy-governed OpenViking tools.
    Mcp {
        #[arg(long, default_value = "claude-code")]
        agent: String,
    },
    /// Execute a lifecycle Hook event (session-start | user-prompt-submit | stop).
    Hook {
        event: String,
        #[arg(long, default_value = "claude-code")]
        agent: String,
    },
    /// Print local queue and policy status as JSON.
    Status,
    /// Drain the active profile's queue. Manual sync reconciles uncertain writes after they settle.
    Sync { #[arg(long)] profile: Option<String> },
    /// Inspect the active profile's capture queue and connectivity.
    Doctor,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Commands::Mcp { agent } => {
            let agent_id = AgentId::parse_str(&agent).ok_or_else(|| {
                anyhow::anyhow!(
                    "Unknown agent '{agent}'. Expected one of: claude-code, codex, pi, antigravity, deepseek-harness"
                )
            })?;
            mcp::run_stdio_server(agent_id).await?;
        }
        Commands::Hook { event, agent } => {
            let agent_id = AgentId::parse_str(&agent).ok_or_else(|| {
                anyhow::anyhow!(
                    "Unknown agent '{agent}'. Expected one of: claude-code, codex, pi, antigravity, deepseek-harness"
                )
            })?;
            hook::run_hook(&event, agent_id).await?;
        }
        Commands::Sync { profile } => {
            let client = OvClient::from_local_config()?;
            if profile.as_deref().is_some_and(|p| p != client.profile_key()) { return Ok(()); }
            let policy = PolicyStore::load_or_init()?;
            if policy.global.can_write() {
                let db = ov_core::dreaming::db::DesktopDb::open_default().map_err(anyhow::Error::msg)?;
                let threshold = if profile.is_some() {policy.global.capture_commit_tokens} else {0};
                let count = ov_core::capture::sync_capture(&db, &client, threshold, profile.is_none()).await.map_err(anyhow::Error::msg)?;
                println!("{}", serde_json::json!({"committed_sessions":count}));
            }
        }
        command @ (Commands::Doctor | Commands::Status) => {
            let client = OvClient::from_local_config()?;
            let policy = PolicyStore::load_or_init()?;
            let db = ov_core::dreaming::db::DesktopDb::open_default().map_err(anyhow::Error::msg)?;
            let doctor = matches!(command, Commands::Doctor);
            if doctor && !policy.global.privacy_mode {
                ov_core::capture::refresh_extraction_tasks(&db,&client).await.map_err(anyhow::Error::msg)?;
            }
            let cfg = OvClient::load_cli_config()?;
            let route = ov_core::policy::router::resolve_route(&policy, &std::env::current_dir()?);
            let mut out = serde_json::json!({
                "account": cfg.account,
                "user": cfg.user,
                "project_peer": ov_core::policy::router::project_peer(&route),
                "project": route.project_slug,
                "resource_uri": route.target_resource_uri,
                "route_source": route.matched_source,
                "capture_queue": db.capture_health(&client.profile_key()).map_err(anyhow::Error::msg)?,
                "profile": client.profile_key(),
                "server_url": client.base_url(),
                "capture_enabled": policy.global.can_write(),
                "privacy_mode": policy.global.privacy_mode,
            });
            if doctor && !policy.global.privacy_mode {
                out["server"] = serde_json::to_value(client.status().await)?;
                out["agents"] = serde_json::to_value(ov_core::adapters::AdapterRegistry::new().detect_all())?;
            }
            println!("{}", serde_json::to_string_pretty(&out)?);
        }
    }
    Ok(())
}
