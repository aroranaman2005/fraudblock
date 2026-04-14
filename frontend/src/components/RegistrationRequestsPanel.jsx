import React, { useState, useEffect } from 'react';
import { api } from '../api';

const RegistrationRequestsPanel = () => {
  const [requests, setRequests] = useState([]);
  const [stats, setStats] = useState({ total: 0, pending: 0, approved: 0, rejected: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [decision, setDecision] = useState({ action: null, reason: '', notes: '' });
  const [processingId, setProcessingId] = useState(null);
  const [showCredentials, setShowCredentials] = useState(null);

  useEffect(() => {
    fetchRequests();
    fetchStats();
    const interval = setInterval(() => {
      fetchRequests();
      fetchStats();
    }, 10000); // Refresh every 10 seconds
    return () => clearInterval(interval);
  }, []);

  const fetchRequests = async () => {
    try {
      const response = await api.get('/registration/admin/pending');
      setRequests(response.data.requests || []);
      setLoading(false);
    } catch (err) {
      setError(err.message || 'Failed to fetch requests');
      setLoading(false);
    }
  };

  const fetchStats = async () => {
    try {
      const response = await api.get('/registration/admin/stats');
      setStats(response.data.stats);
    } catch (err) {
      console.error('Failed to fetch stats:', err);
    }
  };

  const handleApprove = async (requestId) => {
    if (!decision.reason) {
      setError('Please provide a reason for approval');
      return;
    }

    setProcessingId(requestId);
    try {
      const response = await api.patch(`/registration/admin/${requestId}/approve`, {
        reason: decision.reason,
        notes: decision.notes
      });

      setRequests(requests.filter(r => r.id !== requestId));
      setSelectedRequest(null);
      setDecision({ action: null, reason: '', notes: '' });
      setShowCredentials(response.data.credentials);
      await fetchStats();
      setError(null);
    } catch (err) {
      setError(err.message || 'Failed to approve request');
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (requestId) => {
    if (!decision.reason) {
      setError('Please provide a reason for rejection');
      return;
    }

    setProcessingId(requestId);
    try {
      await api.patch(`/registration/admin/${requestId}/reject`, {
        reason: decision.reason,
        notes: decision.notes
      });

      setRequests(requests.filter(r => r.id !== requestId));
      setSelectedRequest(null);
      setDecision({ action: null, reason: '', notes: '' });
      await fetchStats();
      setError(null);
    } catch (err) {
      setError(err.message || 'Failed to reject request');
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
        <h2 className="text-3xl font-bold text-gray-900">User Registration Requests</h2>
        <p className="text-gray-600 mt-2">Review and approve new user registration requests</p>
      </div>

      {/* Statistics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-lg shadow p-6">
          <p className="text-gray-600 text-sm font-medium">Total Requests</p>
          <p className="text-3xl font-bold text-gray-900 mt-2">{stats.total}</p>
        </div>
        <div className="bg-yellow-50 rounded-lg shadow p-6 border-l-4 border-yellow-400">
          <p className="text-gray-600 text-sm font-medium">Pending</p>
          <p className="text-3xl font-bold text-yellow-600 mt-2">{stats.pending}</p>
        </div>
        <div className="bg-green-50 rounded-lg shadow p-6 border-l-4 border-green-400">
          <p className="text-gray-600 text-sm font-medium">Approved</p>
          <p className="text-3xl font-bold text-green-600 mt-2">{stats.approved}</p>
        </div>
        <div className="bg-red-50 rounded-lg shadow p-6 border-l-4 border-red-400">
          <p className="text-gray-600 text-sm font-medium">Rejected</p>
          <p className="text-3xl font-bold text-red-600 mt-2">{stats.rejected}</p>
        </div>
      </div>

      {/* Credentials Display */}
      {showCredentials && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-6">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="font-bold text-green-900 mb-4">✓ User Account Created Successfully!</h3>
              <div className="space-y-2 bg-white p-4 rounded border border-green-200 font-mono text-sm">
                <p><span className="font-bold text-gray-700">Email:</span> <span className="text-gray-900">{showCredentials.email}</span></p>
                <p><span className="font-bold text-gray-700">Temporary Password:</span> <span className="text-gray-900">{showCredentials.temporaryPassword}</span></p>
                <p className="text-gray-600 text-xs mt-3">Note: User must change password on first login</p>
              </div>
              <p className="text-sm text-green-700 mt-4">Make sure to securely send these credentials to the user.</p>
            </div>
            <button
              onClick={() => setShowCredentials(null)}
              className="text-gray-500 hover:text-gray-700"
            >
              ×
            </button>
          </div>
        </div>
      )}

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
          <p className="text-gray-600 mt-4">Loading registration requests...</p>
        </div>
      ) : requests.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-12 text-center">
          <p className="text-gray-600 text-lg">✓ No pending registration requests!</p>
          <p className="text-gray-500 text-sm mt-2">All user requests have been reviewed</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Request List */}
          <div className="lg:col-span-2 space-y-4">
            {requests.map(request => (
              <div
                key={request.id}
                onClick={() => setSelectedRequest(request)}
                className={`bg-white rounded-lg shadow p-4 cursor-pointer transition-all ${
                  selectedRequest?.id === request.id
                    ? 'ring-2 ring-blue-500 shadow-lg'
                    : 'hover:shadow-md'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-3">
                      <h3 className="font-semibold text-gray-900">
                        {request.firstName} {request.lastName}
                      </h3>
                      <span className={`px-3 py-1 rounded-full text-xs font-semibold ${getRoleColor(request.role.name)}`}>
                        {request.role.name.toUpperCase()}
                      </span>
                    </div>
                    <p className="text-sm text-gray-600 mt-1">{request.email}</p>
                    <p className="text-xs text-gray-500 mt-2">
                      Requested: {new Date(request.requestedAt).toLocaleString()}
                    </p>
                    {request.expiresAt && (
                      <p className="text-xs text-gray-500">
                        Expires: {new Date(request.expiresAt).toLocaleDateString()}
                      </p>
                    )}
                  </div>
                  <span className="px-3 py-1 bg-yellow-100 text-yellow-800 rounded-full text-xs font-semibold whitespace-nowrap ml-4">
                    PENDING
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Decision Panel */}
          {selectedRequest && (
            <div className="bg-white rounded-lg shadow p-6 h-fit sticky top-6">
              <h3 className="font-bold text-gray-900 mb-4">Review Request</h3>

              <div className="space-y-4">
                {/* Applicant Info */}
                <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                  <p className="text-sm text-gray-600">Applicant</p>
                  <p className="font-semibold text-gray-900">
                    {selectedRequest.firstName} {selectedRequest.lastName}
                  </p>
                  <p className="text-sm text-gray-600 mt-1">{selectedRequest.email}</p>
                </div>

                {/* Role Requested */}
                <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                  <p className="text-sm text-gray-600">Requested Role</p>
                  <p className="font-semibold text-gray-900 capitalize">{selectedRequest.role.name}</p>
                  <p className="text-sm text-gray-600 mt-1">{selectedRequest.role.description}</p>
                </div>

                {/* Request Date */}
                <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                  <p className="text-sm text-gray-600">Request Date</p>
                  <p className="text-sm text-gray-900">
                    {new Date(selectedRequest.requestedAt).toLocaleString()}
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
                    placeholder="e.g., Application verified, background check passed..."
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    rows="3"
                    disabled={processingId === selectedRequest.id}
                  />
                </div>

                {/* Notes Input */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Internal Notes (Optional)
                  </label>
                  <textarea
                    value={decision.notes}
                    onChange={(e) => setDecision({ ...decision, notes: e.target.value })}
                    placeholder="Internal notes for audit trail..."
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    rows="2"
                    disabled={processingId === selectedRequest.id}
                  />
                </div>

                {/* Action Buttons */}
                <div className="space-y-2 pt-4 border-t border-gray-200">
                  <button
                    onClick={() => handleApprove(selectedRequest.id)}
                    disabled={processingId === selectedRequest.id}
                    className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-400 text-white font-semibold py-2 rounded-lg transition"
                  >
                    {processingId === selectedRequest.id ? '⏳ Processing...' : '✓ Approve & Create Account'}
                  </button>
                  <button
                    onClick={() => handleReject(selectedRequest.id)}
                    disabled={processingId === selectedRequest.id}
                    className="w-full bg-red-600 hover:bg-red-700 disabled:bg-gray-400 text-white font-semibold py-2 rounded-lg transition"
                  >
                    {processingId === selectedRequest.id ? '⏳ Processing...' : '✗ Reject Request'}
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

export default RegistrationRequestsPanel;
