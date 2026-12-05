import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { store } from '../data/store.js';
import { ApplicationUser, Category } from '../domain/entities.js';
import { AssetType, ReportType, UserRole } from '../domain/enums.js';
import {
  auditService,
  claimService,
  matchingService,
  reportService,
} from '../services/implementations.js';

let seeded = false;

export async function seedDatabase(): Promise<void> {
  if (seeded) return;
  seeded = true;

  const passwordHash = await bcrypt.hash('Password123!', 10);
  const now = new Date().toISOString();

  const users: ApplicationUser[] = [
    {
      id: crypto.randomUUID(),
      userName: 'alex.rivera',
      email: 'user@refind.local',
      fullName: 'Alex Rivera',
      passwordHash,
      role: UserRole.RegisteredUser,
      createdAt: now,
      isActive: true,
    },
    {
      id: crypto.randomUUID(),
      userName: 'alice.chen',
      email: 'alice@refind.local',
      fullName: 'Alice Chen',
      passwordHash,
      role: UserRole.RegisteredUser,
      createdAt: now,
      isActive: true,
    },
    {
      id: crypto.randomUUID(),
      userName: 'jordan.taylor',
      email: 'reviewer@refind.local',
      fullName: 'Jordan Taylor',
      passwordHash,
      role: UserRole.Reviewer,
      createdAt: now,
      isActive: true,
    },
    {
      id: crypto.randomUUID(),
      userName: 'morgan.lee',
      email: 'admin@refind.local',
      fullName: 'Morgan Lee',
      passwordHash,
      role: UserRole.Administrator,
      createdAt: now,
      isActive: true,
    },
  ];

  for (const u of users) {
    store.users.set(u.id, u);
  }

  const [alex, alice, jordan, morgan] = users;

  const categories: Category[] = [
    {
      id: crypto.randomUUID(),
      name: 'Electronics & Devices',
      description: 'Laptops, phones, tablets, cameras, and audio gear',
      isActive: true,
    },
    {
      id: crypto.randomUUID(),
      name: 'Wallets, Keys & IDs',
      description: 'Wallets, keychains, badges, and personal identification',
      isActive: true,
    },
    {
      id: crypto.randomUUID(),
      name: 'Bags & Accessories',
      description: 'Backpacks, briefcases, luggage, and eyewear',
      isActive: true,
    },
    {
      id: crypto.randomUUID(),
      name: 'Source Code & Repositories',
      description: 'Misplaced project archives, git repositories, and codebases',
      isActive: true,
    },
    {
      id: crypto.randomUUID(),
      name: 'Design & Media Assets',
      description: 'Figma exports, vector kits, video renders, and creative files',
      isActive: true,
    },
    {
      id: crypto.randomUUID(),
      name: 'Datasets & Documentation',
      description: 'Research datasets, technical docs, and spreadsheet exports',
      isActive: true,
    },
  ];

  for (const c of categories) {
    store.categories.set(c.id, c);
  }

  const [catElectronics, catWallets, catBags, catCode, catDesign] = categories;

  // Physical Lost + Found pair (strong match candidate)
  const lostLaptop = await reportService.createReport({
    userId: alex.id,
    categoryId: catElectronics.id,
    type: ReportType.Lost,
    assetType: AssetType.Physical,
    title: 'Silver MacBook Pro 14-inch left in library study room',
    description:
      'Lost my silver MacBook Pro 14-inch near the 3rd floor quiet study wing. Has a subtle geometric sticker near the hinge and a small scratch on the bottom corner.',
    eventDate: '2026-11-28',
    locationText: 'Central University Library, 3rd Floor',
    physicalDetails: {
      brand: 'Apple',
      model: 'MacBook Pro 14',
      color: 'Silver',
      serialNumber: 'C02YM3X9LVCG',
      distinguishingMarks: 'Geometric hexagon sticker near hinge, minor bottom corner scratch',
    },
  });

  const foundLaptop = await reportService.createReport({
    userId: alice.id,
    categoryId: catElectronics.id,
    type: ReportType.Found,
    assetType: AssetType.Physical,
    title: 'Found Apple MacBook Pro 14 Silver in Central Library',
    description:
      'Turned in a silver Apple MacBook Pro found on a desk on the 3rd floor of the Central Library. Features a geometric sticker on the lid.',
    eventDate: '2026-11-28',
    locationText: 'Central Library 3rd Floor',
    physicalDetails: {
      brand: 'Apple',
      model: 'MacBook Pro 14',
      color: 'Silver',
      distinguishingMarks: 'Geometric sticker near hinge',
    },
  });

  // Physical Lost wallet
  await reportService.createReport({
    userId: alice.id,
    categoryId: catWallets.id,
    type: ReportType.Lost,
    assetType: AssetType.Physical,
    title: 'Brown leather bifold wallet near Metro Station',
    description:
      'Lost a dark brown leather wallet near Northgate Metro entrance during evening commute. Contains transit card and library pass.',
    eventDate: '2026-12-01',
    locationText: 'Northgate Metro Entrance',
    physicalDetails: {
      brand: 'Bellroy',
      model: 'Hide & Seek',
      color: 'Dark Brown',
      distinguishingMarks: 'Embossed initials A.C. inside fold',
    },
  });

  // Physical Found backpack
  await reportService.createReport({
    userId: alex.id,
    categoryId: catBags.id,
    type: ReportType.Found,
    assetType: AssetType.Physical,
    title: 'Charcoal commuter backpack found at Science Building atrium',
    description:
      'Found an unattended charcoal canvas backpack near the coffee kiosk in the Science Building atrium.',
    eventDate: '2026-12-02',
    locationText: 'Science Building Atrium',
    physicalDetails: {
      brand: 'Peak Design',
      model: 'Everyday Backpack 20L',
      color: 'Charcoal',
      distinguishingMarks: 'Brass carabiner clipped to side handle',
    },
  });

  // Digital Lost + Found pair
  const lostArchive = await reportService.createReport({
    userId: alex.id,
    categoryId: catCode.id,
    type: ReportType.Lost,
    assetType: AssetType.Digital,
    title: 'Missing capstone-telemetry-api TypeScript source archive',
    description:
      'Lost access to our team USB drive containing the capstone-telemetry-api Node.js TypeScript microservice repository and OpenAPI spec.',
    eventDate: '2026-11-30',
    locationText: 'Engineering Lab B',
    digitalDetails: {
      fileName: 'capstone-telemetry-api.zip',
      fileExtension: '.zip',
      technology: 'TypeScript / Node.js',
      projectType: 'REST API Microservice',
      repositoryUrl: 'https://github.com/capstone-team/telemetry-api',
      additionalMetadata: 'Contains openapi-spec.yaml and docker-compose setup',
    },
  });

  const foundArchive = await reportService.createReport({
    userId: alice.id,
    categoryId: catCode.id,
    type: ReportType.Found,
    assetType: AssetType.Digital,
    title: 'Found USB drive containing capstone-telemetry-api.zip archive',
    description:
      'Found a flash drive in Engineering Lab B containing a TypeScript Node.js archive named capstone-telemetry-api.zip. Did not redistribute contents.',
    eventDate: '2026-11-30',
    locationText: 'Engineering Lab B Workstation 12',
    digitalDetails: {
      fileName: 'capstone-telemetry-api.zip',
      fileExtension: '.zip',
      technology: 'TypeScript / Node.js',
      projectType: 'REST API Microservice',
      additionalMetadata: 'Includes openapi-spec.yaml',
    },
  });

  await reportService.createReport({
    userId: alice.id,
    categoryId: catDesign.id,
    type: ReportType.Found,
    assetType: AssetType.Digital,
    title: 'Found SD card with campus-brand-guidelines-v3.pdf and SVG icons',
    description:
      'Recovered an SD card near the Design Studio printer containing brand guidelines PDF and vector icon assets.',
    eventDate: '2026-12-03',
    locationText: 'Design Studio Print Room',
    digitalDetails: {
      fileName: 'campus-brand-guidelines-v3.pdf',
      fileExtension: '.pdf',
      technology: 'Figma / SVG',
      projectType: 'Brand Design Kit',
    },
  });

  // Generate AI match suggestions in-process
  await matchingService.generateMatches(lostLaptop.id);
  await matchingService.generateMatches(lostArchive.id);

  // Sample claim awaiting human review
  await claimService.submitClaim({
    foundReportId: foundLaptop.id,
    lostReportId: lostLaptop.id,
    claimantUserId: alex.id,
    description:
      'This is my MacBook Pro 14. The serial number ends in LVCG and there is a small hexagonal geometric sticker near the left hinge.',
  });

  await auditService.log(
    morgan.id,
    'SystemSeeded',
    'System',
    'bootstrap',
    `Seeded initial users (${users.length}), categories (${categories.length}), reports, matches, and sample claim. Reviewer: ${jordan.userName}`,
  );
}
