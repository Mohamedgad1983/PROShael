# Al-Shuail Family Fund - Admin Panel
# Product Requirements Document (PRD)

---

## 1. Project Overview

### 1.1 Product Name
**صندوق عائلة شعيل العنزي - لوحة التحكم**
Al-Shuail Family Fund - Admin Panel

### 1.2 Description
A comprehensive web-based admin dashboard for managing the Al-Shuail family fund organization. The system handles 347+ family members across 10 tribal branches (فخوذ), manages monthly subscriptions (50 SAR), tracks Diya (blood money) cases, charitable initiatives, family tree visualization, and member services.

### 1.3 Technology Stack
- **Frontend**: React + TypeScript + Tailwind CSS
- **Backend**: Node.js + Express
- **Database**: PostgreSQL (Supabase)
- **Hosting**: Cloudflare Pages
- **API**: RESTful API

### 1.4 URLs
- **Admin Panel**: https://alshailfund.com
- **API Backend**: https://api.alshailfund.com
- **Mobile App**: https://app.alshailfund.com

---

## 2. Project Objectives

1. Maintain social cohesion of the Al-Shuail family
2. Manage financial subscriptions and track collections
3. Support participation in family initiatives
4. Document and manage family occasions and events
5. Create interactive family tree from 4th grandfather to descendants
6. Provide easy-to-use interfaces for both admin and members

---

## 3. System Components

### 3.1 Admin Panel (This Document)
- Full control panel for administrators
- Member management
- Financial tracking
- Reports and statistics
- Family tree management
- Event and initiative management
- System settings and configuration

### 3.2 Mobile App (Separate)
- Member login via phone + OTP/Password
- View subscription status
- Pay subscriptions
- View family tree
- Receive notifications

---

## 4. User Roles & Permissions

| Role | Arabic | Permissions |
|------|--------|-------------|
| Super Admin | أدمن رئيسي | Full access to all features |
| Financial Manager | المدير المالي | Subscriptions, payments, financial reports |
| Initiatives Manager | مدير المبادرات | Create/manage initiatives and events |
| Family Tree Manager | مدير الشجرة | Manage family tree and relationships |
| Events Manager | مدير المناسبات | Manage occasions and news |
| Viewer | مشاهد | View-only access |
| Member | عضو | Mobile app access only |

---

## 5. Feature Specifications

### 5.1 Authentication Module

#### 5.1.1 Login
- **Input**: Email + Password
- **Validation**: Required fields, valid email format
- **Success**: Redirect to dashboard
- **Failure**: Show error message
- **Test Credentials**: kept outside the repository

#### 5.1.2 Logout
- Clear session
- Redirect to login page

#### 5.1.3 Session Management
- JWT token authentication
- Auto-refresh tokens
- Session timeout handling

---

### 5.2 Dashboard Module

#### 5.2.1 Statistics Cards
- Total members count
- Active members count
- Total collected amount (SAR)
- Pending subscriptions
- Current month collections

#### 5.2.2 Charts
- Monthly collection trends
- Member distribution by branch
- Payment status pie chart

#### 5.2.3 Recent Activities
- Latest payments
- New member registrations
- Recent events

#### 5.2.4 Quick Actions
- Add new member
- Record payment
- Create announcement

---

### 5.3 Members Management Module

#### 5.3.1 Members List
- Display all 347+ members
- Pagination (20 per page)
- Columns: ID, Name, Phone, Branch, Status, Balance

#### 5.3.2 Search & Filter
- Search by name, phone, member ID
- Filter by branch (فخذ)
- Filter by status (active/inactive)
- Filter by payment status

#### 5.3.3 Add New Member
**Required Fields:**
- Full name (Arabic): الاسم الكامل
- Phone number: رقم الهاتف
- National ID: رقم الهوية
- Branch (فخذ): الفخذ
- Date of birth: تاريخ الميلاد

**Optional Fields:**
- Email
- Address
- Profession
- Photo

#### 5.3.4 Edit Member
- Update all member fields
- Change status
- View payment history

#### 5.3.5 Member Profile
- Personal information
- Subscription history
- Payment records
- Family tree position

#### 5.3.6 Member Numbering
- Format: SH-XXXX (e.g., SH-0001)
- Auto-generated sequential

---

### 5.4 Subscriptions & Payments Module

#### 5.4.1 Subscription Definition
- Admin defines subscription years
- Amount per year (50 SAR/month = 600 SAR/year)
- Start and end dates
- Minimum payment amount

#### 5.4.2 Payment Options
- Full payment (one time)
- Partial payments (installments)
- Minimum payment threshold

#### 5.4.3 Payment Recording
- Select member
- Enter amount
- Select year(s)
- Upload receipt image
- Payment method (bank transfer, cash)

#### 5.4.4 Payment Status
- Paid (مدفوع) - Green
- Pending (مستحق) - Yellow
- Overdue (متأخر) - Red

#### 5.4.5 Pay on Behalf
- Financial manager can record payments for members
- Upload payment receipt
- Audit trail maintained

#### 5.4.6 Minimum Balance Requirement
- 3,000 SAR minimum balance
- Visual indicator: Green (above) / Red (below)

---

### 5.5 Family Tree Module

#### 5.5.1 Tree Visualization
- Interactive family tree display
- Start from 4th grandfather
- Show all descendants
- Expandable/collapsible nodes

#### 5.5.2 Branches (الفخوذ)
- 10 tribal branches
- Each branch has a head
- Members belong to one branch

#### 5.5.3 Relationships
- Parent-child relationships
- Spouse relationships
- Sibling connections

#### 5.5.4 Member Cards
- Photo
- Name
- Member ID
- Birth date
- Profession

#### 5.5.5 Admin Functions
- Add relationships
- Edit connections
- Remove relationships
- Reposition nodes

#### 5.5.6 Member Functions (Mobile)
- View tree
- Add children only
- Cannot edit others

---

### 5.6 Initiatives Module (المبادرات)

#### 5.6.1 Initiative Types
- Diya cases (قضايا الدية)
- Charitable donations
- Family support
- Medical assistance

#### 5.6.2 Create Initiative
- Title (Arabic/English)
- Description
- Target amount
- Start/end dates
- Beneficiary information

#### 5.6.3 Initiative Management
- Track contributions
- Close initiative
- Archive completed
- Generate reports

#### 5.6.4 Disbursement
- Record recipient name
- Delivery date
- Upload financial document

---

### 5.7 Events & Occasions Module (المناسبات)

#### 5.7.1 Event Types
- Weddings
- Funerals
- Births
- Graduations
- Family gatherings

#### 5.7.2 Create Event
- Event title
- Date and time
- Location
- Description
- Images/videos

#### 5.7.3 Event Display
- Calendar view
- List view
- Upcoming events widget

---

### 5.8 Reports Module

#### 5.8.1 Financial Reports
- Total collections
- Outstanding balances
- Monthly trends
- Yearly comparisons

#### 5.8.2 Member Reports
- Active vs inactive
- By branch distribution
- New registrations

#### 5.8.3 Export Options
- Excel (.xlsx)
- PDF
- Print

#### 5.8.4 Date Filters
- Hijri calendar (primary)
- Gregorian calendar (secondary)
- Custom date range

---

### 5.9 Audit Log Module (سجل التدقيق)

#### 5.9.1 Logged Events
- Add/edit/delete data
- Payment operations
- Login/logout
- Settings changes

#### 5.9.2 Log Details
- Timestamp
- User who performed action
- Action type
- Affected data
- IP address

#### 5.9.3 Access
- Super Admin only
- Cannot be deleted

---

### 5.10 Settings Module (الإعدادات) ⚙️

#### 5.10.1 General Settings (الإعدادات العامة)
| Setting | Arabic | Description |
|---------|--------|-------------|
| Organization Name | اسم المنظمة | صندوق عائلة شعيل العنزي |
| Organization Logo | شعار المنظمة | Upload logo image |
| Contact Email | البريد الإلكتروني | Organization email |
| Contact Phone | رقم الهاتف | Organization phone |
| Address | العنوان | Organization address |
| About Us | عن الصندوق | Description text |

#### 5.10.2 Subscription Settings (إعدادات الاشتراكات)
| Setting | Arabic | Description |
|---------|--------|-------------|
| Monthly Amount | قيمة الاشتراك الشهري | 50 SAR |
| Yearly Amount | قيمة الاشتراك السنوي | 600 SAR |
| Minimum Payment | الحد الأدنى للدفعة | Minimum payment amount |
| Start Year | سنة البداية | First subscription year |
| Current Year | السنة الحالية | Active subscription year |
| Grace Period | فترة السماح | Days before overdue |
| Late Fee | رسوم التأخير | Late payment fee (if any) |

#### 5.10.3 Financial Settings (الإعدادات المالية)
| Setting | Arabic | Description |
|---------|--------|-------------|
| Currency | العملة | SAR (ريال سعودي) |
| Bank Name | اسم البنك | Organization bank |
| Account Number | رقم الحساب | Bank account number |
| IBAN | رقم الآيبان | IBAN number |
| Account Holder | اسم صاحب الحساب | Account holder name |
| Minimum Balance | الحد الأدنى للرصيد | 3,000 SAR |

#### 5.10.4 Notification Settings (إعدادات الإشعارات)
| Setting | Arabic | Description |
|---------|--------|-------------|
| Enable SMS | تفعيل الرسائل | Enable/disable SMS notifications |
| Enable WhatsApp | تفعيل الواتساب | Enable/disable WhatsApp |
| Enable Push | تفعيل الإشعارات | Enable/disable push notifications |
| Reminder Days | أيام التذكير | Days before payment reminder |
| Reminder Frequency | تكرار التذكير | How often to remind |
| SMS Provider | مزود الرسائل | Ultramsg / Twilio / etc |
| SMS API Key | مفتاح API | SMS service API key |

#### 5.10.5 User Management (إدارة المستخدمين)
| Feature | Arabic | Description |
|---------|--------|-------------|
| View Users | عرض المستخدمين | List all admin users |
| Add User | إضافة مستخدم | Create new admin account |
| Edit User | تعديل مستخدم | Edit user details |
| Delete User | حذف مستخدم | Remove user account |
| Assign Role | تعيين الدور | Assign role to user |
| Reset Password | إعادة تعيين كلمة المرور | Reset user password |
| Activate/Deactivate | تفعيل/تعطيل | Enable/disable user |

#### 5.10.6 Role Management (إدارة الأدوار)
| Feature | Arabic | Description |
|---------|--------|-------------|
| View Roles | عرض الأدوار | List all roles |
| Create Role | إنشاء دور | Create custom role |
| Edit Role | تعديل دور | Edit role permissions |
| Delete Role | حذف دور | Remove role |
| Assign Permissions | تعيين الصلاحيات | Set role permissions |

#### 5.10.7 Branch Settings (إعدادات الفخوذ)
| Feature | Arabic | Description |
|---------|--------|-------------|
| View Branches | عرض الفخوذ | List all 10 branches |
| Add Branch | إضافة فخذ | Create new branch |
| Edit Branch | تعديل فخذ | Edit branch details |
| Assign Head | تعيين رئيس الفخذ | Set branch head member |
| Branch Order | ترتيب الفخوذ | Display order |

#### 5.10.8 Calendar Settings (إعدادات التقويم)
| Setting | Arabic | Description |
|---------|--------|-------------|
| Primary Calendar | التقويم الأساسي | Hijri / Gregorian |
| Secondary Calendar | التقويم الثانوي | Gregorian / Hijri |
| Date Format | صيغة التاريخ | DD/MM/YYYY |
| Hijri Adjustment | تعديل التقويم الهجري | Days adjustment |

#### 5.10.9 Display Settings (إعدادات العرض)
| Setting | Arabic | Description |
|---------|--------|-------------|
| Language | اللغة | Arabic (primary) |
| Theme | المظهر | Light / Dark |
| Items Per Page | عناصر الصفحة | Pagination (10/20/50) |
| Dashboard Layout | تخطيط لوحة التحكم | Cards arrangement |

#### 5.10.10 Backup Settings (إعدادات النسخ الاحتياطي)
| Feature | Arabic | Description |
|---------|--------|-------------|
| Manual Backup | نسخ احتياطي يدوي | Create backup now |
| Auto Backup | نسخ احتياطي تلقائي | Enable auto backup |
| Backup Frequency | تكرار النسخ | Daily/Weekly/Monthly |
| Download Backup | تحميل النسخة | Download backup file |
| Restore Backup | استعادة النسخة | Restore from backup |

#### 5.10.11 System Information (معلومات النظام)
| Info | Arabic | Description |
|------|--------|-------------|
| Version | الإصدار | Current app version |
| Last Update | آخر تحديث | Last system update |
| Database Size | حجم قاعدة البيانات | DB size in MB |
| Total Members | إجمالي الأعضاء | Member count |
| Total Payments | إجمالي المدفوعات | Payment count |
| Server Status | حالة الخادم | API health check |

#### 5.10.12 Integration Settings (إعدادات التكامل)
| Setting | Arabic | Description |
|---------|--------|-------------|
| API Base URL | رابط الـ API | https://api.alshailfund.com |
| WhatsApp API | واتساب API | Ultramsg configuration |
| Payment Gateway | بوابة الدفع | K-Net settings (future) |
| Analytics | التحليلات | Google Analytics ID |

#### 5.10.13 Security Settings (إعدادات الأمان)
| Setting | Arabic | Description |
|---------|--------|-------------|
| Session Timeout | انتهاء الجلسة | Minutes before auto-logout |
| Password Policy | سياسة كلمة المرور | Min length, complexity |
| Two-Factor Auth | التحقق الثنائي | Enable 2FA |
| IP Whitelist | قائمة IP المسموحة | Allowed IP addresses |
| Login Attempts | محاولات الدخول | Max failed attempts |

---

## 6. UI/UX Requirements

### 6.1 Language
- Primary: Arabic
- Direction: RTL (Right-to-Left)
- Font: Cairo (Google Fonts)

### 6.2 Design System
- Colors: Purple gradient primary (#667eea to #764ba2)
- Clean, modern interface
- Card-based layouts
- Consistent spacing

### 6.3 Responsive Design
- Desktop optimized
- Tablet compatible
- Mobile responsive

### 6.4 Accessibility
- Clear labels
- Proper contrast
- Keyboard navigation

---

## 7. API Endpoints

### 7.1 Authentication
- POST /api/auth/login
- POST /api/auth/logout
- POST /api/auth/refresh

### 7.2 Members
- GET /api/members
- GET /api/members/:id
- POST /api/members
- PUT /api/members/:id
- DELETE /api/members/:id

### 7.3 Payments
- GET /api/payments
- POST /api/payments
- GET /api/payments/member/:id

### 7.4 Subscriptions
- GET /api/subscriptions
- POST /api/subscriptions
- GET /api/subscriptions/status/:memberId

### 7.5 Family Tree
- GET /api/family-tree
- POST /api/family-relationships
- GET /api/family-branches

### 7.6 Activities
- GET /api/activities
- POST /api/activities
- PUT /api/activities/:id

### 7.7 Reports
- GET /api/reports/financial
- GET /api/reports/members
- GET /api/reports/subscriptions

### 7.8 Settings
- GET /api/settings
- PUT /api/settings
- GET /api/settings/:category
- PUT /api/settings/:category

### 7.9 Users
- GET /api/users
- POST /api/users
- PUT /api/users/:id
- DELETE /api/users/:id

### 7.10 Roles
- GET /api/roles
- POST /api/roles
- PUT /api/roles/:id
- DELETE /api/roles/:id

---

## 8. Database Tables (Key)

- members (347+ records)
- users (admin accounts)
- user_roles
- roles
- permissions
- payments
- subscriptions
- subscription_plans
- family_relationships
- family_branches
- activities
- events
- audit_logs
- settings
- app_settings
- system_settings
- notifications

---

## 9. Testing Requirements

### 9.1 Functional Testing
- All CRUD operations
- Form validations
- Navigation flows
- Error handling
- Settings save/load

### 9.2 UI Testing
- RTL layout correctness
- Button functionality
- Form submissions
- Modal dialogs
- Settings forms

### 9.3 API Testing
- Response codes
- Data integrity
- Error responses
- Authentication
- Settings endpoints

### 9.4 Performance Testing
- Page load time < 3 seconds
- API response < 500ms
- Smooth animations

### 9.5 Settings Testing
- All settings save correctly
- Settings persist after refresh
- Default values load
- Validation works
- Role-based access to settings

---

## 10. Test Credentials

```
URL: https://alshailfund.com
Credentials: kept outside the repository
Role: Super Admin (full access)
```

---

## 11. Success Criteria

- ✅ All pages load without errors
- ✅ All forms submit correctly
- ✅ All buttons are functional
- ✅ Arabic RTL displays properly
- ✅ Data displays accurately
- ✅ Reports generate correctly
- ✅ Settings save and persist
- ✅ No console errors
- ✅ Responsive on all devices
- ✅ All settings categories accessible
- ✅ User management works
- ✅ Role permissions enforced

---

## 12. Settings Page Navigation

```
الإعدادات (Settings)
├── الإعدادات العامة (General)
├── إعدادات الاشتراكات (Subscriptions)
├── الإعدادات المالية (Financial)
├── إعدادات الإشعارات (Notifications)
├── إدارة المستخدمين (Users)
├── إدارة الأدوار (Roles)
├── إعدادات الفخوذ (Branches)
├── إعدادات التقويم (Calendar)
├── إعدادات العرض (Display)
├── النسخ الاحتياطي (Backup)
├── معلومات النظام (System Info)
├── التكامل (Integrations)
└── الأمان (Security)
```

---

**Document Version**: 2.0
**Date**: January 2026
**Project**: Al-Shuail Family Fund Management System
