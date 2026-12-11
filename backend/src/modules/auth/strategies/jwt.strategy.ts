import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET as string,
    });
  }

  validate(payload: any) {
    // Only access tokens may call the API. Tokens without a type are from before #71.
    if (payload.type !== 'access') {
      throw new UnauthorizedException();
    }
    return { userId: payload.sub, companyId: payload.companyId, role: payload.role };
  }
}