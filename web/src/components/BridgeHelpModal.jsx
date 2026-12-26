import React from 'react';
import { X, RefreshCw, Download } from 'lucide-react';

export default function BridgeHelpModal({ open, onClose, bridgeStatus, onRecheck }) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>本地 LCU 小助手连接说明</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body-text">
          <div className={`help-status-box ${bridgeStatus.online ? 'ok' : 'warn'}`}>
            <strong>当前状态：</strong>
            {bridgeStatus.online
              ? bridgeStatus.lcuConnected
                ? '已连接本机小助手，且检测到 LoL 客户端正在运行'
                : '已连接本机小助手，但暂未检测到运行中的 LoL 客户端'
              : '未能连接到本机小助手（http://127.0.0.1:29999）'}
          </div>

          <p>
            浏览器出于安全沙箱限制，无法直接读取你电脑上的 <code>lockfile</code> 或访问 LoL 客户端本地接口。
            因此在打游戏的电脑上需要运行轻量级「本地 LCU 小助手」，之后在网页上点一下「自动识别当前房间」即可读取房间 10 人 ID。
          </p>

          <ol className="help-steps">
            <li>
              <strong>下载并运行小助手（仅约 30 KB，秒下载）：</strong>
              <a
                href="/downloads/lcu-bridge.exe"
                download="LoL自定义战绩助手.exe"
                className="download-exe-link"
              >
                <Download size={13} />
                <span>下载 LoL自定义战绩助手.exe</span>
              </a>
              。
            </li>
            <li>
              <strong>双击运行：</strong>小助手会自动打开本网页（若弹出「Windows 已保护你的电脑」，点击 <strong>「更多信息 → 仍要运行」</strong> 即可），保持黑色窗口最小化开启。
            </li>
            <li>
              启动 LoL 客户端并进入房间 / 选人 / 游戏加载界面后，回到网页点击<strong>「自动识别当前房间」</strong> → <strong>「开始查询」</strong>。
            </li>
          </ol>

          <p className="help-tip">
            小助手仅监听本机 <code>127.0.0.1:29999</code>，支持一键读取房间玩家 ID 与免费「自动接受对局」，不会修改任何游戏文件。
          </p>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary-outline" onClick={onRecheck}>
            <RefreshCw size={15} />
            <span>重新检测连接</span>
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            知道了
          </button>
        </div>
      </div>
    </div>
  );
}
