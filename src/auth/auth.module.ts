import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { PrismaModule } from 'src/prisma/prisma.module';
import { readAuthConfig } from './auth.config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { MailService } from './mail.service';
import { RequestRateLimiter } from './rate-limit';
import { RolesGuard } from './roles.guard';

@Module({
  imports: [
    PrismaModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      useFactory: () => {
        const config = readAuthConfig();
        return {
          secret: config.jwtSecret,
          signOptions: { expiresIn: config.accessTtlSeconds },
        };
      },
    }),
  ],
  providers: [
    AuthService,
    JwtStrategy,
    RolesGuard,
    MailService,
    RequestRateLimiter,
  ],
  controllers: [AuthController],
  exports: [JwtStrategy, PassportModule, RolesGuard, JwtModule],
})
export class AuthModule {}
