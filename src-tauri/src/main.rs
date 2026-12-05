// 发布版不弹黑色控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// 这个外壳只负责显示网页版界面。
// 数据更新（到 GitHub Pages 取最新 data.json）和新版本提示都在网页代码里做（src/data.js）。
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("启动失败");
}
