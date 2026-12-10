# E-commerce API

Backend API and real-time service powering the **Aflaosi** marketplace (`aflaosi.com`), merchant tools (`business.aflaosi.com`), and partner workflows (`partners.aflaosi.com`).

## Overview

- **Local Base URL:** `http://localhost:3000`
- **Production Base URL (Example):** `https://api.yourdomain.com`
- **Content Type:** `application/json` (and `multipart/form-data` for media/document uploads)
- **Database & Hosting:** MySQL hosted on an Oracle Cloud server in production, with local MySQL support for development and testing

## Table of Contents

- [Overview](#overview)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Environment Variables](#environment-variables)
  - [Running the Server](#running-the-server)
- [Project Entrypoints & Mounted Routers](#project-entrypoints--mounted-routers)
- [WebSocket & Real-Time Endpoints](#websocket--real-time-endpoints)
- [Scheduled Background Jobs](#scheduled-background-jobs)
- [Core Endpoints Reference](#core-endpoints-reference)
  - [1. System, SEO & Utilities](#1-system-seo--utilities)
  - [2. Authentication & Account Management](#2-authentication--account-management)
  - [3. Products, Listings & Media](#3-products-listings--media)
  - [4. Storefronts, Followers & Reviews](#4-storefronts-followers--reviews)
  - [5. Cart, Orders & Deliveries](#5-cart-orders--deliveries)
  - [6. Inspections, Bookings & Offline Enforcement](#6-inspections-bookings--offline-enforcement)
  - [7. Auctions & Bidding](#7-auctions--bidding)
  - [8. Partners, Affiliates, Ads & Commissions](#8-partners-affiliates-ads--commissions)
  - [9. Payouts, Wallets & Transactions](#9-payouts-wallets--transactions)
  - [10. Messaging, Notifications & Social Previews](#10-messaging-notifications--social-previews)
  - [11. Analytics & Blog](#11-analytics--blog)

## Tech Stack

- **Runtime & Framework:** Node.js, Express (`v5`), Zod (request validation)
- **Database:** MySQL (`mysql2`)
- **Real-Time & Background Jobs:** Socket.IO, WebSockets (`ws`), `node-cron`
- **Auth & Security:** JWT (`jsonwebtoken`), `bcrypt`, CORS, `dotenv`
- **Payments & Cloud Services:** Paystack (`@paystack/inline-js`), Firebase Admin (`firebase-admin`), Google APIs & Google Merchant Center (`@google-shopping/accounts`, `@google-shopping/products`), Nodemailer
- **AI & Tooling:** Google Generative AI (`@google/generative-ai`), OpenAI SDK (`openai`), Model Context Protocol (`@modelcontextprotocol/sdk`)
- **Media, Files & SEO:** Multer, Sharp, PDFKit, ExcelJS, `sitemap`
- **Testing & Code Quality:** Jest, Supertest, ESLint, Prettier

## Getting Started

### Prerequisites

- **Node.js** (v20+ recommended) and **npm**
- **MySQL** installed and running locally on your machine (or via Docker)

### Installation

```bash
git clone https://github.com/grunitzky-gilbert/e-commerce--api.git
cd e-commerce_api
npm install
```

### Environment Variables

Create a `.env` file in the project root with the following configuration:

```env
PORT=3000
SERVER_KEY=your_jwt_signing_secret
JWT_TOKEN=internal_service_bearer_token
API_BASE_URL=https://aflaosi.com/api
PAYSTACK_SECRET_KEY=sk_live_or_test_key
fr_bs_url=https://your-firebase-project.firebaseio.com

# Database credentials (used in ./config/db)
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=your_db_password
DB_NAME=aflaosi_db
```

> **Note:** Place your Firebase `serviceAccount.json` in the project root directory (and ensure it is listed in `.gitignore`). Also verify that `src/uploads/chat/` exists for chat media uploads.

### Running the Server

```bash
# Start the server
node server.js

# Verify health check
curl http://localhost:3000/api/healthz
```

## Project Entrypoints & Mounted Routers

All HTTP routes in `merchantHub.js` are mounted under `/api` in `server.js`:

- **Main Router:** `/api` (`merchantHub.js`)
- **Sub-Routers mounted inside `merchantHub.js` (accessible under `/api/...`):**
  - `/api/payments` & `/api/payments/webhook` (`./route/payment`)
  - `/api/bookings` (`./route/bookingPayment`)
  - `/api/payout` (`./route/payout`)
  - `/api/api` (`./route/withdrawalRoutes`)
  - `/api/review` (`./route/addReview`)
  - `/api/note` (`./route/notify`)
  - `/api/whatsapp` (`./route/whatsappRoute`)
  - `/api/updateOrId` (`./route/updateTransactionId`)
  - `/api/addaffilateSta` (`./route/visitorRecord`)
  - `/api/uploads` (Static file serving from `./uploads`)

## WebSocket & Real-Time Endpoints

### Raw WebSockets (`server.js`)

| Upgrade Path | Module | Purpose |
| :--- | :--- | :--- |
| `/wss/chat` | `./route/chatWebSocket` | Real-time buyer–merchant messaging |
| `/wss/auction` | `./route/auctionWebScoket` & `auctionScheduler` | Live forward auctions & automated auction closing |
| `/wss/reverse` | `./route/reverseAuction` & `reverseAuctionScheduler` | Live reverse auctions & automated scheduling |

### Socket.IO Events (`merchantHub.js`)

| Event Name | Direction | Payload / Behavior |
| :--- | :--- | :--- |
| `join_booking` | Client -> Server | Joins a specific booking room (`bookId`) |
| `update_location` | Agent -> Server | Emits `{ bookId, lat, lng }` to the room |
| `location_received` | Server -> Buyer | Broadcasts `{ lat, lng }` to peers in `bookId` |
| `IN_PROGRESS` | Server -> Room | Emitted when `/api/booking/verify-handshake` succeeds |

## Scheduled Background Jobs

Managed via `node-cron` in `merchantHub.js`:

| Schedule | Task | Description |
| :--- | :--- | :--- |
| `0 0 * * *` (Daily at midnight) | Auto-Approvals | Runs `autoApproveAgentCommissions(2)` and `autoApprovePayment(2)` with a 2-day grace period |
| `*/10 * * * *` (Every 10 mins) | Payment Watcher | Expires overdue `payment_deadlines` and `offline_purchases`, cancels unpaid auctions/orders, suspends defaulting accounts for 7 days, and unsuspends accounts whose `suspended_until <= NOW()` |

## Core Endpoints Reference

All endpoints below are prefixed with `/api`. Protected routes expect the header:

```http
Authorization: Bearer <token>
```

### 1. System, SEO & Utilities

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/healthz` | Public | Health check endpoint (returns `OK`) |
| `GET` | `/api/aflaosi-links.xml` | Public | Generates dynamic XML sitemap for static pages, products, stores, and published blogs |
| `POST` | `/api/shorten` | Public | Creates a 6-character short link (`https://aflaosi.com/<code>`) |
| `GET` | `/api/dashboard-stats` | JWT | Returns total counts of businesses, agents, and buyers |
| `GET` | `/api/verify-account` | Public | Resolves bank or MoMo account name via Paystack (`?accountNumber=&bankCode=`) |

### 2. Authentication & Account Management

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/getBusinessToken/:business_id` | Public | Issues a JWT signed with `SERVER_KEY` |
| `POST` | `/api/addBusiness` | JWT | Registers a new merchant storefront and triggers welcome email + referral tracking |
| `POST` | `/api/businessLogin` | Public | Authenticates merchant via `merchant_email` and `password` |
| `POST` | `/api/addBuyer` | JWT | Registers a new buyer account |
| `POST` | `/api/buyerLogin` | Public | Authenticates buyer (`user_email`, `user_password`) |
| `POST` | `/api/buyerSigin` | Public | Alternate buyer sign-in endpoint |
| `POST` | `/api/addAgent` | JWT | Registers a new field partner/agent |
| `POST` | `/api/agentLogin` | Public | Authenticates an agent (`agent_email` or `agentEmail` + `password`) |
| `POST` | `/api/business-forgot-password` | Public | Generates a 15-minute 6-digit OTP and emails the merchant |
| `POST` | `/api/business-reset-password` | Public | Resets merchant password using email + OTP |
| `POST` | `/api/agent-forgot-password` | Public | Generates a 15-minute 6-digit OTP and emails the agent |
| `POST` | `/api/agent-reset-password` | Public | Resets agent password using email + OTP |
| `POST` | `/api/forgot-password` | Public | Generates a 15-minute 6-digit OTP and emails the buyer |
| `POST` | `/api/reset-password` | Public | Resets buyer password using email + OTP |
| `POST` | `/api/changeBusinessPassword` | JWT | Changes merchant password after verifying `oldpassword` |
| `POST` | `/api/Update_Business_owner` | JWT | Updates merchant owner name |
| `POST` | `/api/Update_Business_phone` | JWT | Updates merchant phone number |
| `POST` | `/api/Update_user_name` | JWT | Updates buyer display name |
| `POST` | `/api/Update_user_phone` | JWT | Updates buyer phone number |
| `POST` | `/api/deleteBusiness` | JWT | Deletes merchant account and all associated listings |
| `POST` | `/api/deleteBuyer` | JWT | Deletes buyer account |
| `GET` | `/api/getSuspended/:business_id` | Public | Checks whether a user/business ID is currently suspended |

### 3. Products, Listings & Media

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/fetchGroupedProducts` | Public | Fetches randomized sample listings across all 12 categories (`?limit=`) |
| `GET` | `/api/serach/:searchTxT` | Public | Searches across food, land, phones, general products, rooms, and vehicles |
| `GET` | `/api/shared/:product_code` | Public | Looks up a shared product by `product_code` across all listing tables |
| `POST` | `/api/addProducts` | JWT | Adds a general/categorized product and sends FCM topic notification |
| `POST` | `/api/addPorducts` | JWT | Alternate general product insertion endpoint |
| `POST` | `/api/addProducts_image` | JWT | Stores additional product images in `product_images` |
| `POST` | `/api/addPorductColor` | JWT | Adds color variants to `product_colors` |
| `POST` | `/api/addPorductSize` | JWT | Adds size variants to `product_sizes` |
| `POST` | `/api/addFood` | JWT | Adds a food listing to `food_model` |
| `POST` | `/api/addVehicle` | JWT | Adds a vehicle listing to `vehicle_model` |
| `POST` | `/api/addPhones` | JWT | Adds a phone/tablet listing to `phone_and_tablet_model` |
| `POST` | `/api/addPhoneImage` | JWT | Adds additional phone images |
| `POST` | `/api/addLand` | JWT | Adds a land listing to `land_model` |
| `POST` | `/api/addRoom` | JWT | Adds a room/rental listing to `room_model` |
| `GET` | `/api/getProduct/:merchant_uid` | JWT | Gets paginated general products by merchant and `categories` |
| `GET` | `/api/getFood/:merchant_uid` | JWT | Gets paginated food listings for a merchant |
| `GET` | `/api/getVehicle/:merchant_uid` | JWT | Gets paginated vehicle listings for a merchant |
| `GET` | `/api/getPhone/:merchant_uid` | JWT | Gets paginated phone/tablet listings for a merchant |
| `GET` | `/api/getLand/:merchant_uid` | JWT | Gets paginated land listings for a merchant |
| `GET` | `/api/getRoom/:merchant_uid` | JWT | Gets paginated room listings for a merchant |
| `GET` | `/api/getProductX` | Public | Public randomized feed for general products (`?categories=&limit=`) |
| `GET` | `/api/getFoodX` | Public | Public randomized feed for food listings |
| `GET` | `/api/getVehicleX` | Public | Public randomized feed for vehicle listings |
| `GET` | `/api/getPhoneX` | Public | Public randomized feed for phone/tablet listings |
| `GET` | `/api/getLandX` | Public | Public randomized feed for land listings |
| `GET` | `/api/getRoomX` | Public | Public randomized feed for room listings |
| `POST` | `/api/editProductPrice` | JWT | Updates price in `product_model` (also `/editFoodPrice`, `/editLandPrice`, `/editPhonePrice`, `/editRoomPrice`, `/editVehiclePrice`) |
| `POST` | `/api/editProductQuantity` | JWT | Updates stock quantity in `product_model` (also `/editPhoneQuantity`, `/editVehicleQuantity`) |
| `POST` | `/api/deleteProduct` | JWT | Deletes item from `product_model` (also `/deleteFood`, `/deleteLand`, `/deletePhone`, `/deleteRoom`, `/deleteVehicle`) |
| `GET` | `/api/product-image/:table/:code` | Public | Serves resized (`1200x630`) JPEG image from a specified product table |
| `GET` | `/api/product-image2/:code` | Public | Serves `1200x630` front product image across all tables |
| `GET` | `/api/product-image3/:code` | Public | Serves `1000x1000` front product image across all tables |
| `GET` | `/api/product-image4/:code` | Public | Serves `1000x1000` side product image across all tables |
| `GET` | `/api/product-image5/:code` | Public | Serves `1000x1000` back product image across all tables |
| `GET` | `/api/getBusinessImage/:code` | Public | Serves resized (`1200x630`) business storefront photo |

### 4. Storefronts, Followers & Reviews

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/business/:merchant_uid` | JWT | Retrieves merchant profile details |
| `GET` | `/api/businessB/:merchant_uid` | Public | Retrieves public merchant profile details |
| `GET` | `/api/getBusinessX/` | Public | Paginated list of all businesses |
| `GET` | `/api/getBusinessXO/` | Public | Paginated business search (`?search=`) |
| `GET` | `/api/getBusinessY/:business_name` | Public | Searches businesses by name with pagination |
| `GET` | `/api/getStock/:business_id` | JWT | Calculates total inventory item count and stock value across all models |
| `POST` | `/api/addRegisterBusiness` | JWT | Submits business registration certificate for verification |
| `POST` | `/api/addUnRegisterBusiness` | JWT | Submits owner ID details for unregistered business verification |
| `POST` | `/api/addFollower` | JWT | Subscribes a buyer to a merchant store |
| `GET` | `/api/getFollowers/:merchant_uid` | JWT | Lists all followers for a merchant |
| `GET` | `/api/getFollowersBuyer/:buyer_uid` | JWT | Lists all stores followed by a buyer |
| `POST` | `/api/addReview` | JWT | Submits a product/merchant review |
| `GET` | `/api/review/:productId` | Public | Retrieves reviews for a given `productId` |

### 5. Cart, Orders & Deliveries

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/addCartItem` | JWT | Adds an item to `cartitem` |
| `GET` | `/api/getCart/:user_id` | Public | Retrieves all cart items for a buyer |
| `POST` | `/api/updateCartItemQuantity` | Public | Updates item quantity in `cartitem` |
| `POST` | `/api/deleteCartItem` | Public | Removes an item from `cartitem` |
| `POST` | `/api/addOrders` | JWT | Creates a `parent_orders` record, splits child `orders` per merchant, and logs escrow `businesstransaction` entries |
| `POST` | `/api/addOfflineOrders` | JWT | Logs a completed offline order (`delivered` / `paid`) with 6% service fee deduction |
| `GET` | `/api/getOrder/:merchant_uid` | JWT | Retrieves paid orders and line items for a specific merchant |
| `GET` | `/api/getOrderX/:userId` | JWT | Retrieves all parent and sub-orders for a buyer |
| `GET` | `/api/getOrderXxx/:orderID` | JWT | Retrieves order details by payment `reference` |
| `GET` | `/api/getOrderX2` | JWT | Retrieves all parent and sub-orders across the platform |
| `GET` | `/api/getAdminOrder` | JWT | Retrieves all paid orders for admin oversight |
| `POST` | `/api/updateOrderStatus` | JWT | Updates order status (`accepted`, `delivered`, `cancelled`) and triggers commission/refund hooks |
| `POST` | `/api/addOrdersAddress` | JWT | Saves a delivery address in `delivery` |
| `GET` | `/api/getOrderDeliveryUser/:userId` | JWT | Lists saved delivery addresses for a user |
| `GET` | `/api/getDefaultOrderDeliveryUser/:userId` | JWT | Fetches the user's default delivery address |
| `POST` | `/api/getOrderDelivery` | JWT | Fetches delivery details by `orerID` |

### 6. Inspections, Bookings & Offline Enforcement

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/addBookings` | JWT | Creates a physical inspection booking and emails buyer & seller |
| `POST` | `/api/decideBooking` | JWT | Updates booking status, scheduled date, and merchant comment |
| `POST` | `/api/bookingUpdate` | JWT | Assigns an inspection agent to a booking and emails execution instructions |
| `POST` | `/api/bookingStatuUpdate` | JWT | Updates `missionStatus` for a booking |
| `POST` | `/api/booking/verify-handshake` | Public | Verifies agent QR/code handshake, sets booking `IN_PROGRESS`, credits agent wallet, and emits Socket.IO `IN_PROGRESS` |
| `POST` | `/api/getBookingByUser` | JWT | Paginated bookings for a buyer (`user_id`) |
| `POST` | `/api/getBookingByMerchantUid` | JWT | Paginated unassigned bookings for a merchant |
| `POST` | `/api/getBookingByMerchantUid_TWO` | JWT | Paginated bookings awaiting agent assignment |
| `POST` | `/api/getBookingByAgent` | JWT | Paginated `ENGAGED` bookings for an agent |
| `GET` | `/api/getAllBooking` | JWT | Paginated list of unassigned bookings |
| `GET` | `/api/getAllBookingA` | JWT | Paginated list of approved/rescheduled bookings |
| `GET` | `/api/bookingCount` | JWT | Returns total count of bookings |
| `POST` | `/api/logOfflinePurchase` | JWT | Logs an offline closing, computes the 6% service fee with a 48-hour deadline, and notifies the seller |
| `POST` | `/api/offlineFeePay` | Public | Lists unpaid offline purchase service fees due for a `seller_uid` |

### 7. Auctions & Bidding

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/addAuction` | JWT | Creates a forward auction and notifies sellers |
| `POST` | `/api/addAuction_r` | JWT | Creates an auction and notifies buyers |
| `POST` | `/api/addReverseAuction` | JWT | Creates a reverse auction request |
| `GET` | `/api/getAllAuction` | JWT | Retrieves randomized active forward auctions |
| `GET` | `/api/getAllReverseAuction` | JWT | Paginated list of reverse auctions |
| `GET` | `/api/getAuction/:auctioner_id` | JWT | Retrieves active auctions for a specific auctioneer |
| `GET` | `/api/getAllAuctionByMerchantID/:merchant_uid` | JWT | Paginated auctions created by a merchant |
| `POST` | `/api/updateAuctionStattus` | JWT | Deactivates an auction (`active=false`) |
| `POST` | `/api/addBid` | JWT | Submits a bid on an auction |
| `GET` | `/api/getBid/:auction_code` | JWT | Retrieves bids for an auction ordered by newest first |
| `POST` | `/api/updateBidStattus` | JWT | Marks a bid as approved (`approved=true`) |
| `POST` | `/api/watchPay` | Public | Retrieves active pending auction payment deadlines for a `buyer_id` |

### 8. Partners, Affiliates, Ads & Commissions

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/getAgent` | JWT | Retrieves agent profile by `agentCode` |
| `POST` | `/api/getRefferredBusiness` | JWT | Lists businesses onboarded using an agent's `referralCode` |
| `POST` | `/api/addPartner` | JWT | Subscribes an agent to a product affiliate/selling deal |
| `POST` | `/api/getPartners` | JWT | Checks agent partnership status for a `product_code` |
| `POST` | `/api/getMyPartners` | JWT | Lists all deals subscribed to by an agent |
| `POST` | `/api/ContractAgreement` | JWT | Sends the exclusive selling deal email and referral link to an agent |
| `POST` | `/api/addCommission` | JWT | Records a commission entry in `agentcommissiontrack` |
| `POST` | `/api/rewardComission` | JWT | Credits pending commissions to `agentWallet` and marks them `paid` |
| `POST` | `/api/CancelComission` | JWT | Cancels pending commissions for a `transaction_id` |
| `POST` | `/api/getAgentCommission` | JWT | Paginated commission history for an agent |
| `POST` | `/api/getAgentCommissionAnnex` | JWT | Paginated commissions filtered by `product_code` and `transaction_id` |
| `POST` | `/api/getaffilateSta` | JWT | Retrieves affiliate click/order stats for an agent & product |
| `POST` | `/api/updateAffiliate` | JWT | Updates affiliate visitor, order, and commission metrics |
| `POST` | `/api/addAds` | JWT | Creates a promotional product campaign in `ads` |
| `GET` | `/api/getAds` | JWT | Paginated list of all active ads |
| `GET` | `/api/getPatAds` | JWT | Fetches ads by `product_code` |
| `POST` | `/api/getAdsProductCode` | Public | Fetches ads matching `product_code` |
| `GET` | `/api/getProductAds/:merchant_uid` | JWT | Lists a merchant's products across all tables for ad creation |
| `POST` | `/api/deleteAds` | JWT | Deletes an ad campaign |

### 9. Payouts, Wallets & Transactions

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/paystack/check-status/:merchant_uid` | Public | Checks if a merchant has configured a payout method |
| `POST` | `/api/save-business-payment-method` | Public | Upserts merchant MoMo or bank payout details |
| `POST` | `/api/save-agent-payment-method` | Public | Upserts agent MoMo or bank payout details |
| `POST` | `/api/businessUpdate` | JWT | Updates merchant `balance` and `assets` |
| `POST` | `/api/addTransaction` | JWT | Logs a ledger record in `businesstransaction` |
| `POST` | `/api/getTransactions` | JWT | Retrieves transaction history for a `merchant_uid` |
| `GET` | `/api/getAdminWithdrawalRequests` | JWT | Counts pending admin withdrawal requests |
| `GET` | `/api/getAdminTransactions` | JWT | Lists all `adminWithdrawalRequests` ordered by creation date |
| `GET` | `/api/getWRequest` | Public | Paginated list of pending withdrawal requests |

### 10. Messaging, Notifications & Social Previews

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/sendMessage` | JWT | Saves a chat message in `chats` |
| `POST` | `/api/getMessage` | JWT | Retrieves conversation history between `sender` and `receiver` |
| `POST` | `/api/getRecentChat` | JWT | Retrieves latest message per sender for an admin/receiver |
| `POST` | `/api/upload/image` | Public | Uploads a chat image (`multipart/form-data`, field `image`) and logs message |
| `POST` | `/api/upload/voice` | Public | Uploads a voice note (`multipart/form-data`, field `voice`) and logs message |
| `POST` | `/api/send-notification` | JWT | Sends an FCM push notification to target device tokens |
| `POST` | `/api/broadcastMessage` | JWT | Broadcasts FCM notifications to `all_users`, `agents`, `businesses`, or `buyer` |
| `POST` | `/api/addToInbox` | JWT | Inserts an entry into `inbox` |
| `POST` | `/api/getInbox` | JWT | Retrieves notifications for `peerId` |
| `POST` | `/api/updateInbox` | JWT | Marks an inbox item as read |
| `GET` | `/api/businessShare` | Public | Renders OpenGraph/Twitter preview HTML and redirects to product deep link |
| `GET` | `/api/agentShare` | Public | Renders OpenGraph preview HTML with `agentCode` attribution |
| `GET` | `/api/storeRefer` | Public | Renders OpenGraph preview HTML and redirects to merchant storefront |
| `GET` | `/api/businessRefer` | Public | Renders OpenGraph preview HTML and redirects to partner merchant onboarding |

### 11. Analytics & Blog

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/addStorePerfomance_first_time` | Public | Increments daily store metrics (`visitor`, `phone_number`, `whatsapp`, `chat`) |
| `POST` | `/api/getStorePeformance` | JWT | Retrieves store performance analytics for `merchant_uid` |
| `POST` | `/api/updateStorePerformance` | JWT | Updates store performance metrics |
| `POST` | `/api/addProductPerfomance_first_time` | JWT | Increments daily product metrics (`visitor`, `ordered`, `whatsapp`, `chat`) |
| `GET` | `/api/getProductPerformance/:product_code` | JWT | Retrieves performance analytics for a product |
| `POST` | `/api/updateProductPerformance` | JWT | Updates product performance metrics |
| `GET` | `/api/getOrderStat/:merchant_uid` | JWT | Retrieves product order statistics for a merchant |
| `POST` | `/api/addOrderStata` | JWT | Records or increments daily product order stats |
| `POST` | `/api/updateOrdeStat` | JWT | Updates order stat quantity by `id` |
| `POST` | `/api/addBlog` | JWT | Publishes a new blog post |
| `GET` | `/api/getBlog` | Public | Paginated list of blog posts |
| `GET` | `/api/blog/:id` | Public | Renders OpenGraph article preview and redirects to `/blog/:id` |
| `POST` | `/api/deleteBlog` | JWT | Deletes a blog post by `id` |