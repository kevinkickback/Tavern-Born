use tauri::{
    webview::NewWindowResponse, App, AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder,
};

const REACT_INSPECTOR: &str = "react-inspector";

pub struct ReactInspector {
    session: uuid::Uuid,
    url: Url,
}

impl ReactInspector {
    pub fn new(app_url: &Url) -> Self {
        let session = uuid::Uuid::new_v4();
        let mut url = app_url.clone();
        url.set_path("/src/devtools/react-inspector.html");
        url.set_query(None);
        url.set_fragment(Some(&session.to_string()));
        Self { session, url }
    }

    pub fn initialization_script(&self) -> String {
        format!("globalThis.__TB_REACT_INSPECTOR__ = '{}';", self.session)
    }

    pub fn open(self, app: &App) -> tauri::Result<()> {
        let url = self.url;
        WebviewWindowBuilder::new(app, REACT_INSPECTOR, WebviewUrl::External(url.clone()))
            .title("React Developer Tools")
            .inner_size(880.0, 650.0)
            .devtools(false)
            .on_navigation(move |destination| destination == &url)
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .build()?;
        Ok(())
    }
}

pub fn close_react_inspector(app: &AppHandle) {
    if let Some(inspector) = app.get_webview_window(REACT_INSPECTOR) {
        let _ = inspector.destroy();
    }
}
