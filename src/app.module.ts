import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { PrismaModule } from './prisma/prisma.module';
import { ServicesModule } from './services/services.module';
import { NailTechProfileModule } from './nail-tech-profile/nail-tech-profile.module';
import { ProfilesModule } from './profiles/profiles.module';
import { AvailabilityModule } from './availability/availability.module';
import { SlotsModule } from './slots/slots.module';
import { AppointmentModule } from './appointment/appointment.module';
import { S3Module } from './s3/s3.module';
import { AdminModule } from './admin/admin.module';
import { ImageModule } from './images/image.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { NotificationModule } from './notification/notification.module';
import { QueueModule } from './queue/queue.module';
import { SmsModule } from './sms/sms.module';

@Module({
  imports: [
    //   TypeOrmModule.forRoot({
    //     type: 'postgres',
    //     host: 'localhost',
    //     port: 5432,
    //     username: 'postgres',
    //     password: 'postgres',
    //     database: 'postgres',
    //     autoLoadEntities: true,
    //     synchronize: true, // Enable in development to auto-create tables
    //   }),
    //   AuthModule,
    // ],
    PrismaModule,
    AuthModule,
    ServicesModule,
    NailTechProfileModule,
    ProfilesModule,
    AvailabilityModule,
    SlotsModule,
    AppointmentModule,
    S3Module,
    ImageModule,
    AdminModule,
    PortfolioModule,
    NotificationModule,
    QueueModule,
    SmsModule,
  ],
})
export class AppModule {}
