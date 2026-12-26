import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';

export interface GoogleProfile {
  googleId: string;
  email: string;
  name: string;
}

@Injectable()
export class GoogleOAuthService {
  private readonly clientId: string;
  private readonly client: OAuth2Client;

  constructor(config: ConfigService) {
    this.clientId = config.getOrThrow<string>('GOOGLE_CLIENT_ID');
    this.client = new OAuth2Client(this.clientId);
  }

  /**
   * Verifies a Google Identity Services ID token locally: signature, issuer,
   * expiry and audience (our GOOGLE_CLIENT_ID). No network call is required.
   */
  async verifyIdToken(idToken: string): Promise<GoogleProfile> {
    let payload;
    try {
      const ticket = await this.client.verifyIdToken({
        idToken,
        audience: this.clientId,
      });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('Invalid Google ID token', {
        errorCode: 'INVALID_GOOGLE_TOKEN',
      });
    }

    if (
      !payload ||
      !payload.sub ||
      !payload.email ||
      payload.email_verified !== true
    ) {
      throw new UnauthorizedException(
        'Google account email is missing or not verified',
        { errorCode: 'INVALID_GOOGLE_TOKEN' },
      );
    }

    const email = payload.email.trim().toLowerCase();
    const name =
      payload.name?.trim() || email.split('@')[0] || 'Google User';

    return {
      googleId: payload.sub,
      email,
      name,
    };
  }
}
