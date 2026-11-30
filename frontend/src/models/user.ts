/** Application user returned by the API. Synthetic emails are already omitted. */
export type PublicUser = {
  id: string;
  username: string;
  role: 'user' | 'admin';
  status: 'pending' | 'active' | 'denied';
  email: string | null;
  recoveryAvailable: boolean;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Fields collected by the registration form. */
export type RegistrationInput = {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
};
