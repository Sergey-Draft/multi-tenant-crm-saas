import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

const user = {
  id: 'user-1',
  email: 'manager@demo.crm',
  password: bcrypt.hashSync('demo1234', 4),
  name: 'Manager',
  companyId: 'company-1',
  role: 'MANAGER',
  createdAt: new Date(),
};

type TokenRow = {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
};
type Where = Partial<Record<keyof TokenRow, unknown>>;

// A tiny in-memory stand-in for the two Prisma tables the service uses.
function fakePrisma() {
  let tokens: TokenRow[] = [];
  const users = [user];

  const matches = (t: TokenRow, where: Where) =>
    Object.entries(where).every(([key, value]) => t[key as keyof TokenRow] === value);

  return {
    tokens: () => tokens,
    user: {
      findUnique: ({ where }: { where: { email: string } }) =>
        users.find((u) => u.email === where.email) ?? null,
    },
    refreshToken: {
      create: ({ data }: { data: Omit<TokenRow, 'id' | 'revokedAt'> }) => {
        const row: TokenRow = { id: `rt-${tokens.length + 1}`, revokedAt: null, ...data };
        tokens.push(row);
        return row;
      },
      findUnique: ({ where }: { where: { tokenHash: string } }) => {
        const row = tokens.find((t) => t.tokenHash === where.tokenHash);
        if (!row) return null;
        const owner = users.find((u) => u.id === row.userId);
        return owner ? { ...row, user: owner } : null;
      },
      updateMany: ({ where, data }: { where: Where; data: Partial<TokenRow> }) => {
        const rows = tokens.filter((t) => matches(t, where));
        rows.forEach((t) => Object.assign(t, data));
        return { count: rows.length };
      },
      deleteMany: ({ where }: { where: { userId: string; expiresAt: { lt: Date } } }) => {
        const before = tokens.length;
        tokens = tokens.filter(
          (t) => !(t.userId === where.userId && t.expiresAt < where.expiresAt.lt),
        );
        return { count: before - tokens.length };
      },
    },
    removeUser: () => users.pop(),
  };
}

describe('AuthService tokens', () => {
  const secret = 'test-secret';
  let prisma: ReturnType<typeof fakePrisma>;
  let service: AuthService;
  let jwt: JwtService;

  beforeEach(() => {
    process.env.JWT_SECRET = secret;
    prisma = fakePrisma();
    jwt = new JwtService({ secret });
    service = new AuthService(prisma as any, jwt);
  });

  const login = () => service.login({ email: user.email, password: 'demo1234' } as any);

  it('returns the same error for a wrong email and a wrong password', async () => {
    await expect(
      service.login({ email: 'nobody@demo.crm', password: 'demo1234' } as any),
    ).rejects.toThrow('Invalid email or password');
    await expect(
      service.login({ email: user.email, password: 'wrong' } as any),
    ).rejects.toThrow('Invalid email or password');
  });

  it('refresh token is not a JWT and is stored only as a hash', async () => {
    const { refreshToken } = await login();

    expect(refreshToken.split('.')).toHaveLength(1);
    expect(prisma.tokens()[0].tokenHash).toBe(hash(refreshToken));
    expect(prisma.tokens()[0].tokenHash).not.toBe(refreshToken);
  });

  it('a refresh token sent as Bearer is rejected by the strategy', async () => {
    const { accessToken, refreshToken } = await login();
    const strategy = new JwtStrategy();

    expect(() => strategy.validate(jwt.decode<object>(accessToken))).not.toThrow();
    // Old style token: same payload without the access type.
    const oldStyle = jwt.decode<object>(jwt.sign({ sub: user.id, companyId: user.companyId }));
    expect(() => strategy.validate(oldStyle)).toThrow(UnauthorizedException);
    // The new refresh token is not even a JWT.
    expect(() => jwt.verify<object>(refreshToken)).toThrow();
  });

  it('rotates: the old refresh token stops working after use', async () => {
    const first = await login();
    const second = await service.refresh(first.refreshToken);

    expect(second.refreshToken).not.toBe(first.refreshToken);
    await expect(service.refresh(first.refreshToken)).rejects.toThrow(UnauthorizedException);
  });

  it('reuse of a used token ends all sessions of the user', async () => {
    const first = await login();
    const second = await service.refresh(first.refreshToken);

    await expect(service.refresh(first.refreshToken)).rejects.toThrow();
    await expect(service.refresh(second.refreshToken)).rejects.toThrow();
  });

  it('a removed user cannot refresh', async () => {
    const { refreshToken } = await login();
    prisma.removeUser();

    await expect(service.refresh(refreshToken)).rejects.toThrow(UnauthorizedException);
  });

  it('an expired refresh token is rejected', async () => {
    const { refreshToken } = await login();
    prisma.tokens()[0].expiresAt = new Date(Date.now() - 1000);

    await expect(service.refresh(refreshToken)).rejects.toThrow('Refresh token expired');
  });

  it('logout revokes the refresh token', async () => {
    const { refreshToken } = await login();
    await service.logout(refreshToken);

    await expect(service.refresh(refreshToken)).rejects.toThrow(UnauthorizedException);
  });

  it('the new access token carries fresh data from the database', async () => {
    const { refreshToken } = await login();
    user.role = 'EMPLOYEE';
    const { accessToken } = await service.refresh(refreshToken);
    user.role = 'MANAGER';

    expect(jwt.decode(accessToken)).toMatchObject({ role: 'EMPLOYEE', type: 'access' });
  });
});
