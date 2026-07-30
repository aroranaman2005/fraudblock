import React, { createContext, useState, useCallback, useEffect } from 'react';

// creating the AuthContext to manage authentication state and actions across the app
export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [tokens, setTokens] = useState(null);
  const [isLoading, setIsLoading] = useState(true); // true until localStorage check completes
  const [error, setError] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  
  useEffect(() => {
    const storedTokens = localStorage.getItem('tokens');
    const storedUser = localStorage.getItem('user');

    if (storedTokens && storedUser) {
      try {
        setTokens(JSON.parse(storedTokens));
        setUser(JSON.parse(storedUser));
        setIsAuthenticated(true);
      } catch (err) {
        console.error('Failed to restore auth from localStorage:', err);
        localStorage.removeItem('tokens');
        localStorage.removeItem('user');
      }
    }
    // Done checking — allow the app to render routes
    setIsLoading(false);
  }, []);

  const login = useCallback(async (email, password) => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch('http://localhost:5000/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      });

      if (!response.ok) {
        try {
          const errorData = await response.json();
          throw new Error(errorData.message || 'Login failed');
        } catch (jsonError) {
          throw new Error(`Login failed: ${response.statusText} (${response.status})`);
        }
      }

      let data;
      try {
        data = await response.json();
      } catch (jsonError) {
        throw new Error('Invalid response from server');
      }
      
      // Extract tokens from nested structure
      const { accessToken, refreshToken } = data.tokens;
      const userData = data.user;

      setTokens({
        accessToken,
        refreshToken,
      });
      setUser(userData);
      setIsAuthenticated(true);

      // Store in localStorage
      localStorage.setItem('tokens', JSON.stringify({ accessToken, refreshToken }));
      localStorage.setItem('user', JSON.stringify(userData));

      return data;
    } catch (err) {
      setError(err.message);
      setIsAuthenticated(false);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    setIsLoading(true);
    try {
      if (tokens?.accessToken) {
        await fetch('http://localhost:5000/api/auth/logout', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${tokens.accessToken}`,
            'Content-Type': 'application/json',
          },
        });
      }
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      setTokens(null);
      setUser(null);
      setIsAuthenticated(false);
      localStorage.removeItem('tokens');
      localStorage.removeItem('user');
      setIsLoading(false);
    }
  }, [tokens]);

  const refreshAccessToken = useCallback(async () => {
    if (!tokens?.refreshToken) {
      setIsAuthenticated(false);
      return false;
    }

    try {
      const response = await fetch('http://localhost:5000/api/auth/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refreshToken: tokens.refreshToken }),
      });

      if (!response.ok) {
        throw new Error('Token refresh failed');
      }

      let data;
      try {
        data = await response.json();
      } catch (jsonError) {
        throw new Error('Invalid response from server');
      }
      const newTokens = {
        accessToken: data.tokens.accessToken,
        refreshToken: tokens.refreshToken, // Keep the same refresh token
      };

      setTokens(newTokens);
      localStorage.setItem('tokens', JSON.stringify(newTokens));
      return true;
    } catch (err) {
      setIsAuthenticated(false);
      localStorage.removeItem('tokens');
      localStorage.removeItem('user');
      return false;
    }
  }, [tokens]);

  const value = {
    user,
    tokens,
    isLoading,
    error,
    isAuthenticated,
    login,
    logout,
    refreshAccessToken,
    hasRole: (requiredRole) => {
      if (!user) return false;
      if (typeof requiredRole === 'string') {
        return user.role?.name === requiredRole;
      }
      return requiredRole.includes(user.role?.name);
    },
    hasPermission: (resource, action) => {
      if (!user) return false;
      return user.permissions?.some(
        (perm) => perm.resource === resource && perm.action === action
      ) || false;
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = React.useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
};
