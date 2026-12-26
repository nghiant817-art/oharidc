use serde::{Deserialize, Serialize};
use serde_json::Value;

const DISCORD_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const DESKTOP_TASK_KEYS: &[&str] = &["PLAY_ON_DESKTOP", "PLAY_ON_DESKTOP_V2", "PLAY_ACTIVITY"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DiscordQuestSummary {
    pub id: String,
    pub name: String,
    pub application_id: String,
    pub application_name: String,
    pub task_types: Vec<String>,
    pub is_desktop_game_quest: bool,
    pub target_seconds: u64,
    pub progress_seconds: f64,
    pub enrolled_at: Option<String>,
    pub completed_at: Option<String>,
    pub expires_at: Option<String>,
    pub is_enrolled: bool,
    pub is_completed: bool,
}

fn json_string(value: Option<&Value>) -> Option<String> {
    match value {
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

fn json_f64(value: Option<&Value>) -> Option<f64> {
    match value {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => s.parse::<f64>().ok(),
        _ => None,
    }
}

pub fn parse_quests_payload(value: &Value) -> Vec<DiscordQuestSummary> {
    let Some(quests) = value.get("quests").and_then(|v| v.as_array()) else {
        return Vec::new();
    };

    let mut result = Vec::with_capacity(quests.len());

    for quest in quests {
        let id = match json_string(quest.get("id")) {
            Some(id) => id,
            None => continue,
        };

        let config = quest.get("config");
        let app = config.and_then(|c| c.get("application"));
        let application_id = json_string(app.and_then(|a| a.get("id"))).unwrap_or_default();
        let application_name = json_string(app.and_then(|a| a.get("name"))).unwrap_or_default();
        let name = json_string(
            config
                .and_then(|c| c.get("messages"))
                .and_then(|m| m.get("quest_name")),
        )
        .unwrap_or_else(|| application_name.clone());
        let expires_at = json_string(config.and_then(|c| c.get("expires_at")));

        let tasks_obj = config
            .and_then(|c| c.get("task_config_v2"))
            .and_then(|tc| tc.get("tasks"))
            .and_then(|t| t.as_object())
            .or_else(|| {
                config
                    .and_then(|c| c.get("task_config"))
                    .and_then(|tc| tc.get("tasks"))
                    .and_then(|t| t.as_object())
            });

        let mut task_types = Vec::new();
        let mut matched_desktop_key: Option<String> = None;
        let mut target_seconds: u64 = 900;

        if let Some(tasks) = tasks_obj {
            for (key, task_val) in tasks {
                task_types.push(key.clone());
                if matched_desktop_key.is_none() && DESKTOP_TASK_KEYS.contains(&key.as_str()) {
                    matched_desktop_key = Some(key.clone());
                    if let Some(t) = json_f64(task_val.get("target")) {
                        if t > 0.0 {
                            target_seconds = t.round() as u64;
                        }
                    }
                }
            }
        }
        task_types.sort();

        let is_desktop_game_quest = matched_desktop_key.is_some();

        let user_status = quest.get("user_status");
        let enrolled_at = json_string(user_status.and_then(|u| u.get("enrolled_at")));
        let completed_at = json_string(user_status.and_then(|u| u.get("completed_at")));

        let progress_seconds = matched_desktop_key
            .as_deref()
            .and_then(|key| {
                user_status
                    .and_then(|u| u.get("progress"))
                    .and_then(|p| p.get(key))
                    .and_then(|entry| json_f64(entry.get("value")))
            })
            .unwrap_or(0.0);

        let is_enrolled = enrolled_at.is_some();
        let is_completed = completed_at.is_some()
            || (is_desktop_game_quest
                && target_seconds > 0
                && progress_seconds >= target_seconds as f64);

        result.push(DiscordQuestSummary {
            id,
            name,
            application_id,
            application_name,
            task_types,
            is_desktop_game_quest,
            target_seconds,
            progress_seconds,
            enrolled_at,
            completed_at,
            expires_at,
            is_enrolled,
            is_completed,
        });
    }

    result
}

pub fn classify_discord_error(status: u16, body: &str) -> String {
    if body.contains("captcha_key") || body.contains("captcha_service") {
        return "CAPTCHA_REQUIRED: Discord yêu cầu xác minh CAPTCHA. Vui lòng mở Discord và nhận quest thủ công (tool không vượt CAPTCHA).".to_string();
    }

    match status {
        401 => "UNAUTHORIZED: Discord Token không hợp lệ hoặc đã hết hạn (HTTP 401).".to_string(),
        403 => "FORBIDDEN: Tài khoản không có quyền truy cập endpoint này (HTTP 403).".to_string(),
        429 => {
            "RATE_LIMITED: Discord đang giới hạn tốc độ gọi API (HTTP 429). Vui lòng đợi một lát."
                .to_string()
        }
        _ => {
            let snippet: String = body.chars().take(200).collect();
            format!("HTTP {}: {}", status, snippet)
        }
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn fetch_discord_quests(token: String) -> Result<Vec<DiscordQuestSummary>, String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return Err("Discord Token không được để trống.".to_string());
    }

    let client = tauri_plugin_http::reqwest::Client::new();
    let res = client
        .get("https://discord.com/api/v9/quests/@me")
        .header("Authorization", trimmed)
        .header("Accept", "application/json")
        .header("User-Agent", DISCORD_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Lỗi kết nối tới Discord API: {}", e))?;

    let status = res.status().as_u16();
    let body = res
        .text()
        .await
        .map_err(|e| format!("Lỗi đọc phản hồi từ Discord API: {}", e))?;

    if !(200..300).contains(&status) {
        return Err(classify_discord_error(status, &body));
    }

    let payload: Value =
        serde_json::from_str(&body).map_err(|e| format!("Lỗi parse JSON quests: {}", e))?;

    Ok(parse_quests_payload(&payload))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn enroll_discord_quest(token: String, quest_id: String) -> Result<Value, String> {
    let trimmed_token = token.trim();
    let trimmed_quest_id = quest_id.trim();
    if trimmed_token.is_empty() {
        return Err("Discord Token không được để trống.".to_string());
    }
    if trimmed_quest_id.is_empty() {
        return Err("Quest ID không hợp lệ.".to_string());
    }

    let url = format!("https://discord.com/api/v9/quests/{}/enroll", trimmed_quest_id);
    let body_json = serde_json::json!({
        "location": 11,
        "is_targeted": false
    })
    .to_string();

    let client = tauri_plugin_http::reqwest::Client::new();
    let res = client
        .post(&url)
        .header("Authorization", trimmed_token)
        .header("Accept", "application/json")
        .header("Content-Type", "application/json")
        .header("User-Agent", DISCORD_USER_AGENT)
        .body(body_json)
        .send()
        .await
        .map_err(|e| format!("Lỗi kết nối khi Start quest: {}", e))?;

    let status = res.status().as_u16();
    let body = res
        .text()
        .await
        .map_err(|e| format!("Lỗi đọc phản hồi khi Start quest: {}", e))?;

    if !(200..300).contains(&status) {
        return Err(classify_discord_error(status, &body));
    }

    serde_json::from_str(&body).map_err(|e| format!("Lỗi parse JSON phản hồi enroll: {}", e))
}

#[cfg(test)]
mod tests {
    use super::{classify_discord_error, parse_quests_payload};
    use serde_json::json;

    #[test]
    fn test_parse_quests_payload_variants() {
        let payload = json!({
            "quests": [
                {
                    "id": "q_enrolled",
                    "config": {
                        "application": { "id": "1234567890123456789", "name": "Test Game A" },
                        "messages": { "quest_name": "Play Test Game A" },
                        "expires_at": "2027-01-01T00:00:00Z",
                        "task_config_v2": {
                            "tasks": {
                                "PLAY_ON_DESKTOP": { "target": 900 }
                            }
                        }
                    },
                    "user_status": {
                        "enrolled_at": "2026-12-26T10:00:00Z",
                        "completed_at": null,
                        "progress": {
                            "PLAY_ON_DESKTOP": { "value": 420.5 }
                        }
                    }
                },
                {
                    "id": "q_unenrolled",
                    "config": {
                        "application": { "id": "999", "name": "Game B" },
                        "messages": { "quest_name": "Play Game B" },
                        "task_config": {
                            "tasks": {
                                "PLAY_ON_DESKTOP_V2": { "target": 900 }
                            }
                        }
                    },
                    "user_status": null
                },
                {
                    "id": "q_completed",
                    "config": {
                        "application": { "id": "888", "name": "Game C" },
                        "messages": { "quest_name": "Play Game C" },
                        "task_config_v2": {
                            "tasks": {
                                "PLAY_ON_DESKTOP": { "target": 900 }
                            }
                        }
                    },
                    "user_status": {
                        "enrolled_at": "2026-12-26T09:00:00Z",
                        "completed_at": "2026-12-26T09:16:00Z",
                        "progress": {
                            "PLAY_ON_DESKTOP": { "value": 900 }
                        }
                    }
                },
                {
                    "id": "q_video_only",
                    "config": {
                        "application": { "id": "777", "name": "Video Promo" },
                        "messages": { "quest_name": "Watch Trailer" },
                        "task_config_v2": {
                            "tasks": {
                                "WATCH_VIDEO": { "target": 60 }
                            }
                        }
                    },
                    "user_status": null
                }
            ]
        });

        let quests = parse_quests_payload(&payload);
        assert_eq!(quests.len(), 4);

        let a = &quests[0];
        assert_eq!(a.id, "q_enrolled");
        assert_eq!(a.application_id, "1234567890123456789");
        assert!(a.is_desktop_game_quest);
        assert!(a.is_enrolled);
        assert!(!a.is_completed);
        assert_eq!(a.target_seconds, 900);
        assert!((a.progress_seconds - 420.5).abs() < 0.001);

        let b = &quests[1];
        assert_eq!(b.id, "q_unenrolled");
        assert!(b.is_desktop_game_quest);
        assert!(!b.is_enrolled);
        assert!(!b.is_completed);

        let c = &quests[2];
        assert!(c.is_desktop_game_quest);
        assert!(c.is_enrolled);
        assert!(c.is_completed);

        let d = &quests[3];
        assert!(!d.is_desktop_game_quest);
        assert_eq!(d.task_types, vec!["WATCH_VIDEO".to_string()]);
    }

    #[test]
    fn test_classify_discord_error() {
        let captcha = classify_discord_error(400, r#"{"captcha_key":["captcha-required"]}"#);
        assert!(captcha.starts_with("CAPTCHA_REQUIRED"));

        let unauth = classify_discord_error(401, "Unauthorized");
        assert!(unauth.starts_with("UNAUTHORIZED"));

        let forbidden = classify_discord_error(403, "Forbidden");
        assert!(forbidden.starts_with("FORBIDDEN"));

        let rate_limited = classify_discord_error(429, "Too Many Requests");
        assert!(rate_limited.starts_with("RATE_LIMITED"));

        let other = classify_discord_error(500, "Internal Server Error");
        assert!(other.starts_with("HTTP 500:"));
    }
}
