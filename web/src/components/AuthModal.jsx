import React, { useState } from 'react';
import { X, Gift, LogIn, UserPlus } from 'lucide-react';
import { loginAccount, registerAccount } from '../api.js';

export default function AuthModal({
  open,
  initialTab = 'login',
  newUserCredits = 10,
  savedRefCode = '',
  onClose,
  onSuccess,
}) {
  const [tab, setTab] = useState(initialTab);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const switchTab = (next) => {
    setTab(next);
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setError('请输入用户名和密码');
      return;
    }

    if (tab === 'register' && password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }

    setSubmitting(true);
    try {
      const res =
        tab === 'register'
          ? await registerAccount({ username: cleanUser, password, refCode: savedRefCode })
          : await loginAccount({ username: cleanUser, password });

      if (res?.token && res?.user) {
        setPassword('');
        setConfirmPassword('');
        onSuccess({ token: res.token, user: res.user, isRegister: tab === 'register' });
        onClose();
      }
    } catch (err) {
      setError(err?.message || '操作失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card modal-auth" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{tab === 'login' ? '账号登录' : '注册新账号'}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab ${tab === 'login' ? 'active' : ''}`}
            onClick={() => switchTab('login')}
          >
            <LogIn size={14} />
            <span>登录</span>
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'register' ? 'active' : ''}`}
            onClick={() => switchTab('register')}
          >
            <UserPlus size={14} />
            <span>注册（送 {newUserCredits} 次）</span>
          </button>
        </div>

        {tab === 'register' && (
          <div className="gift-banner">
            <Gift size={15} />
            <span>
              {savedRefCode ? '通过好友邀请链接注册 · ' : '新用户注册即送 '}
              <strong>{newUserCredits} 次</strong>免费整房查询
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          <label className="form-field">
            <span>用户名</span>
            <input
              type="text"
              className="text-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="3~24位字母、数字、下划线或中文"
              autoComplete="username"
              autoFocus
            />
          </label>

          <label className="form-field">
            <span>密码</span>
            <input
              type="text"
              className="text-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={tab === 'register' ? '6~64位（明文显示方便核对）' : '请输入密码'}
              autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
            />
          </label>

          {tab === 'register' && (
            <label className="form-field">
              <span>确认密码</span>
              <input
                type="text"
                className="text-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="再次输入密码"
                autoComplete="new-password"
              />
            </label>
          )}

          {error && <div className="form-error">{error}</div>}

          <div className="modal-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? '提交中...' : tab === 'login' ? '立即登录' : '注册并领取次数'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
