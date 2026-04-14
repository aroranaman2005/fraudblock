import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const Login = () => {
  const navigate = useNavigate();
  const { login, isLoading, error } = useAuth();
  const [formData, setFormData] = useState({
    email: '',
    password: '',
  });
  const [localError, setLocalError] = useState('');
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [consentData, setConsentData] = useState({
    type: null,
    text: '',
    accepted: false,
    loading: false
  });

  // to handle input changes
  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
    setLocalError(''); // Clear error on input change
  };

  const fetchConsentText = async (type) => {
    try {
      setConsentData(prev => ({ ...prev, loading: true }));
      const response = await fetch(`http://localhost:5000/api/consent/text/${type}`);
      const data = await response.json();

      if (data.success) {
        setConsentData({
          type,
          text: data.text,
          accepted: false,
          loading: false
        });
        setShowConsentModal(true);
      }
    } catch (err) {
      setLocalError('Failed to load consent text');
      setConsentData(prev => ({ ...prev, loading: false }));
    }
  };

  const handleConsentAccept = async () => {
    try {
      setConsentData(prev => ({ ...prev, loading: true }));

      // Submit consent
      const consentResponse = await fetch('http://localhost:5000/api/consent/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: formData.email,
          consentType: consentData.type,
          consentAccepted: true
        })
      });

      if (!consentResponse.ok) {
        throw new Error('Failed to submit consent');
      }

      // Show success and redirect to login
      setLocalError('');
      setShowConsentModal(false);
      alert('✓ Consent submitted successfully! An administrator will review your request and you will receive login credentials within 1-2 business days.');

      // Reset form
      setFormData({
        email: '',
        password: ''
      });
      setConsentData({
        type: null,
        text: '',
        accepted: false,
        loading: false
      });
    } catch (err) {
      setLocalError(err.message || 'Failed to process consent');
      setConsentData(prev => ({ ...prev, loading: false }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLocalError('');

    if (!formData.email || !formData.password) {
      setLocalError('Please fill in all fields');
      return;
    }

    try {
      // Try to login with existing credentials
      const result = await login(formData.email, formData.password);

      // Login successful - redirect to dashboard
      if (result && result.success) {
        navigate('/dashboard');
      }
    } catch (err) {
      // Check if user is not found vs wrong password
      const errorMessage = err.message || 'Login failed';

      // If user doesn't exist, redirect to registration
      if (errorMessage.includes('Invalid email or password')) {
        // Wait a moment then show option to register
        setTimeout(() => {
          if (!formData.email.includes('@')) {
            setLocalError('Invalid email format');
          } else {
            setLocalError('User not found. Click "Request Access" to register.');
          }
        }, 500);
      } else {
        setLocalError(errorMessage);
      }
    }
  };

  return (
    <div className="min-h-screen bg-linear-to-br from-blue-900 to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="mb-4 flex justify-center">
            <div className="bg-blue-600 p-3 rounded-full">
              <svg
                className="w-8 h-8 text-white"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                />
              </svg>
            </div>
          </div>
          <h1 className="text-3xl font-bold text-white mb-2">FraudBlock AI</h1>
          <p className="text-gray-400">Intelligent Fraud Detection System</p>
        </div>

        {/* Login Card */}
        <div className="bg-slate-800 rounded-lg shadow-xl p-8 border border-slate-700">
          <h2 className="text-2xl font-bold text-white mb-6">Sign In</h2>

          {/* Error Messages */}
          {(error || localError) && (
            <div className="mb-4 p-4 bg-red-900/30 border border-red-500/50 rounded-lg">
              <p className="text-red-400 text-sm">{error || localError}</p>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Email Input */}
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-gray-300 mb-2">
                Email Address
              </label>
              <input
                type="email"
                id="email"
                name="email"
                value={formData.email}
                onChange={handleChange}
                placeholder="admin@fraudblock.io"
                className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                disabled={isLoading || consentData.loading}
              />
            </div>

            {/* Password Input */}
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-gray-300 mb-2">
                Password
              </label>
              <input
                type="password"
                id="password"
                name="password"
                value={formData.password}
                onChange={handleChange}
                placeholder="••••••••"
                className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                disabled={isLoading || consentData.loading}
              />
            </div>
            
            {/* Sign In Button */}
            <button
              type="submit"
              disabled={isLoading || consentData.loading}
              className="w-full mt-6 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white font-semibold py-2 rounded-lg transition duration-200"
            >
              {isLoading || consentData.loading ? (
                <span className="flex items-center justify-center">
                  <svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  {consentData.loading ? 'Loading...' : 'Signing in...'}
                </span>
              ) : (
                'Sign In'
              )}
            </button>
          </form>

          {/* Demo Credentials Info */}
          <div className="mt-6 pt-6 border-t border-slate-700">
            <p className="text-xs text-gray-400 mb-3">📝 Demo Credentials:</p>
            <div className="space-y-2 text-xs text-gray-500 bg-slate-700/50 p-3 rounded">
              <p><span className="text-blue-400 font-semibold">Admin:</span> admin@fraudblock.io / Admin@1234</p>
              <p><span className="text-green-400 font-semibold">Developer:</span> developer@fraudblock.io / Developer@1234</p>
              <p><span className="text-purple-400 font-semibold">Client:</span> client@fraudblock.io / Client@1234</p>
            </div>
          </div>

          {/* Registration Link */}
          <div className="mt-6 pt-6 border-t border-slate-700 text-center">
            <p className="text-sm text-gray-400">
              New to FraudBlock AI?{' '}
              <Link to="/register" className="text-blue-400 hover:text-blue-300 font-semibold">
                Request Access
              </Link>
            </p>
          </div>
        </div>

        {/* Footer */}
        <p className="text-center text-gray-500 text-sm mt-6">
          ICICI Bank © 2026 | Powered by FraudBlock AI
        </p>
      </div>

      {/* Consent Modal */}
      {showConsentModal && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center p-4 z-50">
          <div className="bg-slate-800 rounded-lg shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col border border-slate-700">
            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-700">
              <h3 className="text-xl font-bold text-white">
                📋 {consentData.type === 'terms' ? 'Terms of Service' : 'Consent Required'}
              </h3>
              <p className="text-sm text-gray-400 mt-1">Please read and accept to continue</p>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto px-6 py-4">
              <div className="text-gray-300 text-sm whitespace-pre-wrap font-mono bg-slate-900/50 p-4 rounded border border-slate-700">
                {consentData.text}
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-slate-700 space-y-3">
              <button
                onClick={handleConsentAccept}
                disabled={consentData.loading}
                className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 text-white font-semibold py-2 rounded-lg transition duration-200"
              >
                {consentData.loading ? 'Processing...' : '✓ I Accept & Continue'}
              </button>
              <button
                onClick={() => setShowConsentModal(false)}
                disabled={consentData.loading}
                className="w-full bg-slate-700 hover:bg-slate-600 disabled:bg-gray-600 text-gray-300 font-semibold py-2 rounded-lg transition duration-200"
              >
                Decline
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Login;
