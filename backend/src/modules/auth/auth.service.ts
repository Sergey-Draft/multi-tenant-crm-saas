import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import * as bcrypt from 'bcrypt';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';

const ACCESS_TOKEN_TTL = '15m';
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService
  ) {}

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existing) {
      throw new ConflictException('User already exists');
    }

    const company = await this.prisma.company.create({
      data: {
        name: dto.companyName,
        plan: 'FREE',
      },
    });

    const hash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: {
        name: dto.name,
        email: dto.email,
        password: hash,
        role: dto.role,
        companyId: company.id,
      },
    });

    return {
      company: {
        id: company.id,
        name: company.name,
        role: user.role,
      },
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    const isMatch = user && (await bcrypt.compare(dto.password, user.password));

    if (!user || !isMatch) {
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.prisma.refreshToken.deleteMany({
      where: { userId: user.id, expiresAt: { lt: new Date() } },
    });

    return {
      accessToken: this.signAccessToken(user),
      refreshToken: await this.createRefreshToken(user.id),
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
        name: user.name,
      },
    };
  }

  async me(currentUser: any) {
    const userData = await this.prisma.user.findUnique({
      where: { id: currentUser.userId },
    });
    return {
      userId: userData?.id,
      name: userData?.name,
      email: userData?.email,
      companyId: userData?.companyId,
      createdAt: userData?.createdAt,
      role: userData?.role,
    };
  }

  async refresh(refreshToken: string) {
    if (!refreshToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: { user: true },
    });

    if (!stored) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // A used token came back: it may have been stolen, so end all sessions of this user.
    if (stored.revokedAt) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (stored.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    // Two requests with the same token: only one of them may win.
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    return {
      accessToken: this.signAccessToken(stored.user),
      refreshToken: await this.createRefreshToken(stored.userId),
    };
  }

  async logout(refreshToken: string) {
    if (refreshToken) {
      await this.prisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(refreshToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return { ok: true };
  }

  private signAccessToken(user: User) {
    return this.jwt.sign(
      {
        sub: user.id,
        companyId: user.companyId,
        email: user.email,
        role: user.role,
        type: 'access',
      },
      { expiresIn: ACCESS_TOKEN_TTL },
    );
  }

  private async createRefreshToken(userId: string) {
    const token = randomBytes(32).toString('hex');
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      },
    });
    return token;
  }
}
