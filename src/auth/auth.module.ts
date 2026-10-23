import {
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { tr } from '../common/i18n.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DB, type Db } from '../db/database.js';
import { agents } from '../db/schema.js';
import { AuthGuard, CurrentAgent, Public, type AuthUser } from './auth.guard.js';
import { verifyPassword } from './password.js';

const LoginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string) {
    const agent = await this.db.query.agents.findFirst({
      where: eq(agents.email, email.toLowerCase()),
    });
    if (!agent || !(await verifyPassword(password, agent.passwordHash))) {
      throw new UnauthorizedException(tr('Credenciales incorrectas', 'Invalid email or password'));
    }
    const user: AuthUser = {
      id: agent.id,
      email: agent.email,
      name: agent.name,
      role: agent.role,
    };
    return { token: await this.jwt.signAsync(user), user };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  login(
    @Body(new ZodValidationPipe(LoginSchema))
    body: z.infer<typeof LoginSchema>,
  ) {
    return this.auth.login(body.email, body.password);
  }

  @Get('me')
  me(@CurrentAgent() user: AuthUser) {
    return user;
  }
}

@Module({
  imports: [
    JwtModule.register({
      secret: process.env.JWT_SECRET ?? 'proppilot-dev-secret-change-me',
      signOptions: { expiresIn: '7d' },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AuthModule {}
