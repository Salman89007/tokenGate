use keyring::Entry;

const SERVICE_NAME: &str = "TokenGate";

#[tauri::command]
pub fn save_provider_key(provider_id: String, api_key: String) -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, &provider_id).map_err(|e| e.to_string())?;
    entry.set_password(&api_key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_provider_key(provider_id: String) -> Result<Option<String>, String> {
    let entry = Entry::new(SERVICE_NAME, &provider_id).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(pw) => Ok(Some(pw)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn delete_provider_key(provider_id: String) -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, &provider_id).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
