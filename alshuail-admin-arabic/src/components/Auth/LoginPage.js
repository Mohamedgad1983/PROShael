import React,{ useState } from 'react';
import { useNavigate } from 'react-router-dom';
import logo from '../../assets/logo.svg';
import { useAuth } from '../../contexts/AuthContext';
import './LoginPage.css';

import { logger } from '../../utils/logger';

const LoginPage = ({ onLogin = () => {} }) => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [formData, setFormData] = useState({
    phone: '',
    password: ''
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const result = await login(formData.phone.trim(), formData.password.trim());

      if (result.success) {
        // Check if password change is required
        if (result.requires_password_change || result.is_first_login) {
          navigate('/mobile/change-password', {
            state: { isFirstLogin: result.is_first_login }
          });
          return;
        }

        // Call parent onLogin function if provided
        if (onLogin) {
          onLogin(result.user, result.token);
        }

        // Redirect based on role
        if (result.user.role === 'member' || result.user.role === 'user_member' || !result.user.role) {
          navigate('/mobile/dashboard');
        } else {
          // Admin users go to admin dashboard
          navigate('/admin/dashboard');
        }
      } else {
        setError(result.error || 'خطأ في تسجيل الدخول');
      }
    } catch (error) {
      logger.error('Login error:', { error });
      setError('خطأ في الاتصال بالخادم');
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e) => {
    setFormData(prev => ({
      ...prev,
      [e.target.name]: e.target.value.trim()
    }));
  };

  return (
    <div className="login-container" dir="rtl">
      <div className="login-form-wrapper">
        <div className="login-header">
          <img
            src={logo}
            alt="Shuail Al-Anzi Fund"
            style={{
              width: '150px',
              height: '150px',
              marginBottom: '20px',
              filter: 'drop-shadow(0 4px 6px rgba(0, 0, 0, 0.1))'
            }}
          />
          <h1>صندوق شعيل العنزي</h1>
          <p>Shuail Al-Anzi Fund</p>
          <div style={{
            background: 'linear-gradient(135deg, rgba(94,92,230,0.1) 0%, rgba(191,90,242,0.1) 100%)',
            padding: '12px 20px',
            borderRadius: '10px',
            marginTop: '15px'
          }}>
            <p style={{ fontSize: '14px', color: '#5E5CE6', fontWeight: '600' }}>
              مرحباً بكم في نظام الإدارة
            </p>
            <p style={{ fontSize: '12px', color: '#666', marginTop: '5px' }}>
              S.A.F Management System
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="login-form">
          <div className="form-group">
            <label htmlFor="phone">رقم الهاتف</label>
            <input
              type="tel"
              id="phone"
              name="phone"
              value={formData.phone}
              onChange={handleInputChange}
              placeholder="+96550123456"
              required
              dir="ltr"
              style={{
                direction: 'ltr',
                textAlign: 'left',
                unicodeBidi: 'embed',
                fontFamily: 'Arial, Helvetica, sans-serif'
              }}
            />
          </div>

          <div className="form-group">
            <label htmlFor="password">كلمة المرور</label>
            <input
              type="password"
              id="password"
              name="password"
              value={formData.password}
              onChange={handleInputChange}
              placeholder="••••••••"
              required
            />
          </div>

          {error && (
            <div className="error-message">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="login-button"
            disabled={loading}
          >
            {loading ? 'جاري التحميل...' : 'تسجيل الدخول'}
          </button>
        </form>

        <div className="login-footer">
          <p>للمساعدة التقنية، تواصل مع إدارة النظام</p>
          <div className="demo-credentials">
            <small>
              <strong>بيانات تجريبية:</strong><br />
              الهاتف: +96550123456<br />
              كلمة المرور: كلمة مرور مؤقتة من الإدارة<br />
              تُحدَّد الصلاحيات تلقائياً من الخادم
            </small>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
