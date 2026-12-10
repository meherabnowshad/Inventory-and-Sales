import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { LoginPage } from '../pages/LoginPage';
import { AuthProvider } from '../context/AuthContext';
import * as api from '../services/api';

const makeAxiosError = (status: number) =>
  new AxiosError('Request failed', undefined, undefined, undefined, {
    status,
    statusText: 'Error',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: {},
  });

const mockedNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockedNavigate,
  };
});

describe('LoginPage Component (IMS-06.1 / FR-AUTH-01)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.spyOn(api.apiClient, 'post').mockRejectedValue(new Error('Network offline in test'));
  });

  const renderLoginPage = () => {
    return render(
      <BrowserRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </BrowserRouter>,
    );
  };

  it('renders form inputs with accessible labels and no prefilled secrets', () => {
    renderLoginPage();

    const usernameInput = screen.getByLabelText(/username or email/i) as HTMLInputElement;
    const passwordInput = screen.getByLabelText(/^password$/i) as HTMLInputElement;

    expect(usernameInput).toBeInTheDocument();
    expect(usernameInput.value).toBe('');

    expect(passwordInput).toBeInTheDocument();
    expect(passwordInput.value).toBe('');
  });

  it('displays client validation errors when submitting empty fields', async () => {
    renderLoginPage();

    const submitBtn = screen.getByRole('button', { name: /sign in/i });
    fireEvent.click(submitBtn);

    expect(await screen.findByText(/username or email is required/i)).toBeInTheDocument();
    expect(await screen.findByText(/password is required/i)).toBeInTheDocument();
  });

  it('flags malformed email format when input contains @ (FR-AUTH-01)', async () => {
    renderLoginPage();

    const usernameInput = screen.getByLabelText(/username or email/i);
    const passwordInput = screen.getByLabelText(/^password$/i);
    const submitBtn = screen.getByRole('button', { name: /sign in/i });

    // Enter a malformed email (has @ but invalid format)
    fireEvent.change(usernameInput, { target: { value: 'user@' } });
    fireEvent.change(passwordInput, { target: { value: 'Smart@1234' } });
    fireEvent.click(submitBtn);

    expect(await screen.findByText(/please enter a valid email address/i)).toBeInTheDocument();
  });

  it('accepts plain usernames without email validation', async () => {
    renderLoginPage();

    const usernameInput = screen.getByLabelText(/username or email/i);
    const passwordInput = screen.getByLabelText(/^password$/i);
    const submitBtn = screen.getByRole('button', { name: /sign in/i });

    // A plain username (no @) should not trigger email format validation
    fireEvent.change(usernameInput, { target: { value: 'sadia' } });
    fireEvent.change(passwordInput, { target: { value: 'Smart@1234' } });
    fireEvent.click(submitBtn);

    // Should NOT show email validation error — form passes client validation
    await waitFor(() => {
      expect(screen.queryByText(/please enter a valid email address/i)).not.toBeInTheDocument();
    });
  });

  it('enforces password minimum length of 8 characters (FR-AUTH-04)', async () => {
    renderLoginPage();

    const usernameInput = screen.getByLabelText(/username or email/i);
    const passwordInput = screen.getByLabelText(/^password$/i);
    const submitBtn = screen.getByRole('button', { name: /sign in/i });

    fireEvent.change(usernameInput, { target: { value: 'sadia' } });
    fireEvent.change(passwordInput, { target: { value: 'short' } });
    fireEvent.click(submitBtn);

    expect(await screen.findByText(/password must be at least 8 characters/i)).toBeInTheDocument();
  });

  it('displays one generic error that names no field on wrong login (FR-AUTH-01)', async () => {
    vi.spyOn(api.apiClient, 'post').mockRejectedValueOnce(makeAxiosError(401));
    renderLoginPage();

    const usernameInput = screen.getByLabelText(/username or email/i);
    const passwordInput = screen.getByLabelText(/^password$/i);
    const submitBtn = screen.getByRole('button', { name: /sign in/i });

    // Submit invalid credentials
    fireEvent.change(usernameInput, { target: { value: 'unknown_user' } });
    fireEvent.change(passwordInput, { target: { value: 'WrongPassword123' } });
    fireEvent.click(submitBtn);

    // FR-AUTH-01 Acceptance criteria: wrong login shows one generic error that names no field
    const alertBox = await screen.findByRole('alert');
    expect(alertBox).toHaveTextContent(/invalid username or password/i);
  });

  it('displays server unavailable error on network or 5xx failure without mock login', async () => {
    renderLoginPage();

    const usernameInput = screen.getByLabelText(/username or email/i);
    const passwordInput = screen.getByLabelText(/^password$/i);
    const submitBtn = screen.getByRole('button', { name: /sign in/i });

    fireEvent.change(usernameInput, { target: { value: 'sadia' } });
    fireEvent.change(passwordInput, { target: { value: 'Smart@1234' } });
    fireEvent.click(submitBtn);

    const alertBox = await screen.findByRole('alert');
    expect(alertBox).toHaveTextContent(/server unavailable\. please try again\./i);
    expect(mockedNavigate).not.toHaveBeenCalled();
  });

  it('successfully logs in with valid credentials and navigates to the role home screen', async () => {
    vi.spyOn(api.apiClient, 'post').mockResolvedValueOnce({
      data: {
        user: {
          id: 2,
          name: 'Rafi Ahmed',
          username: 'rafi',
          email: 'rafi@smartmart.local',
          role: 'Sales Staff',
        },
        token: 'real-jwt-token',
        accessToken: 'real-jwt-token',
      },
    } as never);
    renderLoginPage();

    const usernameInput = screen.getByLabelText(/username or email/i);
    const passwordInput = screen.getByLabelText(/^password$/i);
    const submitBtn = screen.getByRole('button', { name: /sign in/i });

    // Login as Rafi (Sales Staff)
    fireEvent.change(usernameInput, { target: { value: 'rafi' } });
    fireEvent.change(passwordInput, { target: { value: 'Smart@1234' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      // Sales Staff home screen is /sales per Gherkin scenario
      expect(mockedNavigate).toHaveBeenCalledWith('/sales', { replace: true });
    });
  });

  it('does not render demo test accounts or hardcoded password on the login page', () => {
    renderLoginPage();

    expect(screen.queryByText(/demo test accounts/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Smart@1234/i)).not.toBeInTheDocument();
  });

  it('toggles password visibility when clicking the eye icon', () => {
    renderLoginPage();

    const passwordInput = screen.getByLabelText(/^password$/i) as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    const toggleBtn = screen.getByRole('button', { name: /show password/i });
    fireEvent.click(toggleBtn);
    expect(passwordInput.type).toBe('text');

    const hideBtn = screen.getByRole('button', { name: /hide password/i });
    fireEvent.click(hideBtn);
    expect(passwordInput.type).toBe('password');
  });

  it('redirects Sales Staff and Store Staff to their role home screen when redirected from "/" (IMS-06 / FR-AUTH-01)', async () => {
    for (const [username, role, expectedPath] of [
      ['rafi', 'Sales Staff', '/sales'],
      ['mitu', 'Store Staff', '/inventory'],
    ] as const) {
      vi.clearAllMocks();
      localStorage.clear();
      vi.spyOn(api.apiClient, 'post').mockResolvedValueOnce({
        data: {
          user: { id: 2, name: username, username, email: `${username}@smartmart.local`, role },
          token: 'real-jwt-token',
          accessToken: 'real-jwt-token',
        },
      } as never);

      const { unmount } = render(
        <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: { pathname: '/' } } }]}>
          <AuthProvider>
            <LoginPage />
          </AuthProvider>
        </MemoryRouter>,
      );

      fireEvent.change(screen.getByLabelText(/username or email/i), {
        target: { value: username },
      });
      fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'Smart@1234' } });
      fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

      await waitFor(() => {
        expect(mockedNavigate).toHaveBeenCalledWith(expectedPath, { replace: true });
      });
      unmount();
    }
  });

  it('preserves deep-link redirect when redirected from a non-root route', async () => {
    vi.spyOn(api.apiClient, 'post').mockResolvedValueOnce({
      data: {
        user: {
          id: 2,
          name: 'Rafi Ahmed',
          username: 'rafi',
          email: 'rafi@smartmart.local',
          role: 'Sales Staff',
        },
        token: 'real-jwt-token',
        accessToken: 'real-jwt-token',
      },
    } as never);
    render(
      <MemoryRouter
        initialEntries={[{ pathname: '/login', state: { from: { pathname: '/categories' } } }]}
      >
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/username or email/i), { target: { value: 'rafi' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'Smart@1234' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(mockedNavigate).toHaveBeenCalledWith('/categories', { replace: true });
    });
  });
});
