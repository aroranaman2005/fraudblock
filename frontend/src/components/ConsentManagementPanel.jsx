import React, { useState, useEffect } from 'react';
import { api } from '../api';

const ConsentManagementPanel = () => {
  const [consents, setConsents] = useState([]);
  const [stats, setStats] = useState({ total: 0, pending: 0, accepted: 0, rejected: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedConsent, setSelectedConsent] = useState(null);
  const [decision, setDecision] = useState({ action: null, reason: '', notes: '' });
  const [processingId, setProcessingId] = useState(null);

  useEffect(() => {
    fetchConsents();
    fetchStats();
    const interval = setInterval(() => {
      fetchConsents();
      fetchStats();
    }, 10000); // Refresh every 10 seconds
    return () => clearInterval(interval);
  }, []);

  const fetchConsents = async () => {
    try {
      const response = await api.get('/consent/admin/pending');
      setConsents(response.data.consents || []);
      setLoading(false);
    } catch (err) {
      setError(err.message || 'Failed to fetch consents');
      setLoading(false);
    }
  };

  const fetchStats = async () => {
    try {
      const response = await api.get('/consent/admin/stats');
      setStats(response.data.stats);
    } catch (err) {
      console.error('Failed to fetch stats:', err);
    }
  };

  const handleApprove = async (consentId) => {
    if (!decision.reason) {
      setError('Please provide a reason for approval');
      return;
    }

    setProcessingId(consentId);
    try {
      await api.patch(`/consent/admin/${consentId}/approve`, {
        reason: decision.reason,
        notes: decision.notes
      });
      
      setConsents(consents.filter(c => c.id !== consentId));
      setSelectedConsent(null);
      setDecision({ action: null, reason: '', notes: '' });
      await fetchStats();
      setError(null);
    } catch (err) {
      setError(err.message || 'Failed to approve consent');
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (consentId) => {
    if (!decision.reason) {
      setError('Please provide a reason for rejection');
      return;
    }

    setProcessingId(consentId);
    try {
      await api.patch(`/consent/admin/${consentId}/reject`, {
        reason: decision.reason,
        notes: decision.notes
      });
      
      setConsents(consents.filter(c => c.id !== consentId));
      setSelectedConsent(null);
      setDecision({ action: null, reason: '', notes: '' });
      await fetchStats();
      setError(null);
    } catch (err) {
      setError(err.message || 'Failed to reject consent');
    } finally {
      setProcessingId(null);
    }
  };

  const getRoleColor = (roleName) => {
    const colors = {
      admin: 'bg-red-100 text-red-800',
      developer: 'bg-blue-100 text-blue-800',
      client: 'bg-green-100 text-green-800'
    };
    return colors[roleName] || 'bg-gray-100 text-gray-800';
  };

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-3xl font-bold text-gray-900">Consent Management</h2>
        <p className="text-gray-600 mt-2">Approve or reject pending user consents</p>
      </div>

      {/* Statistics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-lg shadow p-6">
          <p className="text-gray-600 text-sm font-medium">Total Consents</p>
          <p className="text-3xl font-bold text-gray-900 mt-2">{stats.total}</p>
        </div>
        <div className="bg-yellow-50 rounded-lg shadow p-6 border-l-4 border-yellow-400">
          <p className="text-gray-600 text-sm font-medium">Pending</p>
          <p className="text-3xl font-bold text-yellow-600 mt-2">{stats.pending}</p>
        </div>
        <div className="bg-green-50 rounded-lg shadow p-6 border-l-4 border-green-400">
          <p className="text-gray-600 text-sm font-medium">Approved</p>
          <p className="text-3xl font-bold text-green-600 mt-2">{stats.accepted}</p>
        </div>
        <div className="bg-red-50 rounded-lg shadow p-6 border-l-4 border-red-400">
          <p className="text-gray-600 text-sm font-medium">Rejected</p>
          <p className="text-3xl font-bold text-red-600 mt-2">{stats.rejected}</p>
        </div>
      </div>

      {/* Error Alert */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <p className="text-red-800 text-sm">{error}</p>
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="text-center py-12">
          <div className="inline-block animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
          <p className="text-gray-600 mt-4">Loading consents...</p>
        </div>
      ) : consents.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-12 text-center">
          <p className="text-gray-600 text-lg">✓ All consents have been reviewed!</p>
          <p className="text-gray-500 text-sm mt-2">No pending consents at this time</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Consent List */}
          <div className="lg:col-span-2 space-y-4">
            {consents.map(consent => (
              <div
                key={consent.id}
                onClick={() => setSelectedConsent(consent)}
                className={`bg-white rounded-lg shadow p-4 cursor-pointer transition-all ${
                  selectedConsent?.id === consent.id
                    ? 'ring-2 ring-blue-500 shadow-lg'
                    : 'hover:shadow-md'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-3">
                      <h3 className="font-semibold text-gray-900">
                        {consent.user.firstName} {consent.user.lastName}
                      </h3>
                      <span className={`px-3 py-1 rounded-full text-xs font-semibold ${getRoleColor(consent.user.role.name)}`}>
                        {consent.user.role.name.toUpperCase()}
                      </span>
                    </div>
                    <p className="text-sm text-gray-600 mt-1">{consent.user.email}</p>
                    <p className="text-sm text-gray-500 mt-1">
                      📋 Type: <span className="font-medium text-gray-700">{consent.type}</span>
                    </p>
                    <p className="text-xs text-gray-500 mt-2">
                      Requested: {new Date(consent.requestedAt).toLocaleString()}
                    </p>
                  </div>
                  <span className="px-3 py-1 bg-yellow-100 text-yellow-800 rounded-full text-xs font-semibold whitespace-nowrap ml-4">
                    PENDING
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Decision Panel */}
          {selectedConsent && (
            <div className="bg-white rounded-lg shadow p-6 h-fit sticky top-6">
              <h3 className="font-bold text-gray-900 mb-4">Decision Panel</h3>
              
              <div className="space-y-4">
                {/* User Info */}
                <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                  <p className="text-sm text-gray-600">User</p>
                  <p className="font-semibold text-gray-900">
                    {selectedConsent.user.firstName} {selectedConsent.user.lastName}
                  </p>
                  <p className="text-sm text-gray-600 mt-1">{selectedConsent.user.email}</p>
                </div>

                {/* Consent Details */}
                <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                  <p className="text-sm text-gray-600">Consent Type</p>
                  <p className="font-semibold text-gray-900 capitalize">{selectedConsent.type}</p>
                  <p className="text-sm text-gray-600 mt-2">Requested on</p>
                  <p className="text-sm text-gray-900">
                    {new Date(selectedConsent.requestedAt).toLocaleString()}
                  </p>
                </div>

                {/* Reason Input */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Approval/Rejection Reason *
                  </label>
                  <textarea
                    value={decision.reason}
                    onChange={(e) => setDecision({ ...decision, reason: e.target.value })}
                    placeholder="e.g., Terms accepted, documentation verified..."
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    rows="3"
                    disabled={processingId === selectedConsent.id}
                  />
                </div>

                {/* Notes Input */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Additional Notes (Optional)
                  </label>
                  <textarea
                    value={decision.notes}
                    onChange={(e) => setDecision({ ...decision, notes: e.target.value })}
                    placeholder="Internal notes for audit trail..."
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    rows="2"
                    disabled={processingId === selectedConsent.id}
                  />
                </div>

                {/* Action Buttons */}
                <div className="space-y-2 pt-4 border-t border-gray-200">
                  <button
                    onClick={() => handleApprove(selectedConsent.id)}
                    disabled={processingId === selectedConsent.id}
                    className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-400 text-white font-semibold py-2 rounded-lg transition"
                  >
                    {processingId === selectedConsent.id ? '⏳ Processing...' : '✓ Approve'}
                  </button>
                  <button
                    onClick={() => handleReject(selectedConsent.id)}
                    disabled={processingId === selectedConsent.id}
                    className="w-full bg-red-600 hover:bg-red-700 disabled:bg-gray-400 text-white font-semibold py-2 rounded-lg transition"
                  >
                    {processingId === selectedConsent.id ? '⏳ Processing...' : '✗ Reject'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ConsentManagementPanel;
