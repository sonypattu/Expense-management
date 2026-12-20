import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import { AppError } from '../../middleware/errors';
import { Category, Department, Organization, RefreshToken, User, type Role } from '../../models';
import { DEFAULT_CATEGORIES } from '../categories/defaults';
import { DEMO_ORG_SLUG, DEFAULT_DEMO_PASSWORD } from '../../db/seed-demo';
import { hashToken, randomToken, signAccessToken } from './tokens';

export interface AuthConfig {
  jwtSecret: string;
  accessTtlMin: number;
  refreshDays: number;
  inviteTtlDays: number;
  appUrl: string;
  demoLoginEnabled: boolean;
}

export interface Session {
  accessToken: string;
  expiresIn: number; // seconds
  refreshToken: string;
  refreshExpiresAt: Date;
  user: MeDto;
}

export interface MeDto {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  employeeCode?: string | null;
  /** Last 4 digits of this person's company cards. */
  cardLast4s: string[];
  department: { id: string; name: string } | null;
  manager: { id: string; name: string } | null;
  org: { id: string; name: string; slug: string; isDemo: boolean };
}

const BCRYPT_COST = 12;
// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_COST);

const invalidCredentials = () => new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');

export class AuthService {
  constructor(private readonly cfg: AuthConfig) {}

  /** Creates a new organisation with its first user (who gets every role). */
  async signupOrg(input: { companyName: string; name: string; email: string; password: string }): Promise<Session> {
    if (await User.exists({ email: input.email })) {
      throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists', { email: 'Already registered' });
    }
    const slugBase = input.companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'company';
    const org = await Organization.create({ name: input.companyName, slug: `${slugBase}-${randomToken().slice(0, 6).toLowerCase()}` });
    try {
      const dept = await Department.create({ orgId: org._id, name: 'General', code: 'GEN' });
      await Category.insertMany(DEFAULT_CATEGORIES.map((c) => ({ ...c, orgId: org._id })));
      const user = await User.create({
        orgId: org._id,
        email: input.email,
        name: input.name,
        roles: ['employee', 'manager', 'finance', 'admin'],
        departmentId: dept._id,
        status: 'active',
        passwordHash: await bcrypt.hash(input.password, BCRYPT_COST),
      });
      await Department.updateOne({ _id: dept._id }, { headUserId: user._id });
      return this.startSession(user._id);
    } catch (err) {
      // No multi-document transaction (works on any MongoDB); undo the partial sign-up instead.
      await Promise.all([
        User.deleteMany({ orgId: org._id }),
        Category.deleteMany({ orgId: org._id }),
        Department.deleteMany({ orgId: org._id }),
        Organization.deleteOne({ _id: org._id }),
      ]);
      if ((err as { code?: number }).code === 11000) {
        throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists', { email: 'Already registered' });
      }
      throw err;
    }
  }

  async login(email: string, password: string, userAgent?: string): Promise<Session> {
    const user = await User.findOne({ email }).select('+passwordHash');
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !user.passwordHash || !ok) throw invalidCredentials();
    if (user.status === 'disabled') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Your account is disabled. Please contact your administrator.');
    }
    if (user.status !== 'active') throw invalidCredentials();
    await User.updateOne({ _id: user._id }, { lastLoginAt: new Date() });
    return this.startSession(user._id, userAgent);
  }

  /**
   * Rotates a refresh token. A token that was already used (rotated or revoked) means it may
   * have been stolen, so every session of that user is ended.
   */
  async refresh(refreshToken: string | undefined, userAgent?: string): Promise<Session> {
    if (!refreshToken) throw new AppError(401, 'UNAUTHORIZED', 'Please sign in again');
    const stored = await RefreshToken.findOne({ tokenHash: hashToken(refreshToken) });
    if (!stored) throw new AppError(401, 'UNAUTHORIZED', 'Please sign in again');

    if (stored.revokedAt) {
      await RefreshToken.updateMany({ userId: stored.userId, revokedAt: null }, { revokedAt: new Date() });
      throw new AppError(401, 'SESSION_REVOKED', 'Your session was ended for security reasons. Please sign in again.');
    }
    if (stored.expiresAt.getTime() <= Date.now()) throw new AppError(401, 'UNAUTHORIZED', 'Please sign in again');

    const user = await User.findById(stored.userId).lean();
    if (!user || user.status !== 'active') {
      await RefreshToken.updateMany({ userId: stored.userId, revokedAt: null }, { revokedAt: new Date() });
      throw new AppError(401, 'UNAUTHORIZED', 'Please sign in again');
    }

    const session = await this.startSession(user._id, userAgent);
    // Only one concurrent refresh can win; a second one with the same token is treated as reuse.
    const rotated = await RefreshToken.updateOne(
      { _id: stored._id, revokedAt: null },
      { revokedAt: new Date(), replacedByHash: hashToken(session.refreshToken) },
    );
    if (rotated.modifiedCount === 0) {
      await RefreshToken.updateMany({ userId: stored.userId, revokedAt: null }, { revokedAt: new Date() });
      throw new AppError(401, 'SESSION_REVOKED', 'Your session was ended for security reasons. Please sign in again.');
    }
    return session;
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await RefreshToken.updateOne({ tokenHash: hashToken(refreshToken), revokedAt: null }, { revokedAt: new Date() });
  }

  /** Ends every session of a user (used when an admin disables them). */
  async revokeAll(userId: Types.ObjectId): Promise<void> {
    await RefreshToken.updateMany({ userId, revokedAt: null }, { revokedAt: new Date() });
  }

  async acceptInvite(token: string, password: string, name?: string): Promise<Session> {
    const user = await User.findOne({ inviteTokenHash: hashToken(token), status: 'invited' });
    if (!user || !user.inviteExpiresAt || user.inviteExpiresAt.getTime() < Date.now()) {
      throw new AppError(400, 'INVITE_INVALID', 'This invitation link is invalid or has expired. Ask your administrator for a new one.');
    }
    await User.updateOne(
      { _id: user._id },
      {
        $set: { passwordHash: await bcrypt.hash(password, BCRYPT_COST), status: 'active', lastLoginAt: new Date(), ...(name ? { name } : {}) },
        $unset: { inviteTokenHash: 1, inviteExpiresAt: 1 },
      },
    );
    return this.startSession(user._id);
  }

  /** Creates an invite token for a user; returns the link the admin shares. */
  async issueInvite(userId: Types.ObjectId): Promise<{ inviteUrl: string; expiresAt: Date }> {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + this.cfg.inviteTtlDays * 24 * 3600 * 1000);
    await User.updateOne({ _id: userId }, { inviteTokenHash: hashToken(token), inviteExpiresAt: expiresAt });
    return { inviteUrl: `${this.cfg.appUrl.replace(/\/$/, '')}/accept-invite?token=${token}`, expiresAt };
  }

  async invitePreview(token: string): Promise<{ name: string; email: string; orgName: string }> {
    const user = await User.findOne({ inviteTokenHash: hashToken(token), status: 'invited' }).lean();
    if (!user || !user.inviteExpiresAt || user.inviteExpiresAt.getTime() < Date.now()) {
      throw new AppError(400, 'INVITE_INVALID', 'This invitation link is invalid or has expired. Ask your administrator for a new one.');
    }
    const org = await Organization.findById(user.orgId).lean();
    return { name: user.name, email: user.email, orgName: org?.name ?? '' };
  }

  async me(userId: Types.ObjectId | string): Promise<MeDto> {
    const user = await User.findById(userId).lean();
    if (!user || user.status !== 'active') throw new AppError(401, 'UNAUTHORIZED', 'Please sign in again');
    const [org, dept, manager] = await Promise.all([
      Organization.findById(user.orgId).lean(),
      Department.findOne({ _id: user.departmentId, orgId: user.orgId }).lean(),
      user.managerId ? User.findOne({ _id: user.managerId, orgId: user.orgId }).lean() : null,
    ]);
    if (!org) throw new AppError(401, 'UNAUTHORIZED', 'Please sign in again');
    return {
      id: String(user._id),
      name: user.name,
      email: user.email,
      roles: user.roles as Role[],
      employeeCode: user.employeeCode,
      cardLast4s: user.cardLast4s ?? [],
      department: dept ? { id: String(dept._id), name: dept.name } : null,
      manager: manager ? { id: String(manager._id), name: manager.name } : null,
      org: { id: String(org._id), name: org.name, slug: org.slug, isDemo: !!org.isDemo },
    };
  }

  /** One-click demo sign-ins shown on the login page (only when enabled and the demo company exists). */
  async demoAccounts(): Promise<{ password: string; accounts: { email: string; name: string; roles: Role[] }[] }> {
    if (!this.cfg.demoLoginEnabled) return { password: '', accounts: [] };
    const org = await Organization.findOne({ slug: DEMO_ORG_SLUG }).lean();
    if (!org) return { password: '', accounts: [] };
    const users = await User.find({ orgId: org._id, status: 'active' }).sort({ employeeCode: 1 }).lean();
    return {
      password: DEFAULT_DEMO_PASSWORD,
      accounts: users.map((u) => ({ email: u.email, name: u.name, roles: u.roles as Role[] })),
    };
  }

  private async startSession(userId: Types.ObjectId, userAgent?: string): Promise<Session> {
    const user = await this.me(userId);
    const refreshToken = randomToken();
    const refreshExpiresAt = new Date(Date.now() + this.cfg.refreshDays * 24 * 3600 * 1000);
    await RefreshToken.create({
      orgId: new Types.ObjectId(user.org.id),
      userId,
      tokenHash: hashToken(refreshToken),
      expiresAt: refreshExpiresAt,
      userAgent: userAgent?.slice(0, 200),
    });
    return {
      accessToken: signAccessToken({ sub: user.id, orgId: user.org.id, roles: user.roles }, this.cfg.jwtSecret, this.cfg.accessTtlMin),
      expiresIn: this.cfg.accessTtlMin * 60,
      refreshToken,
      refreshExpiresAt,
      user,
    };
  }
}
