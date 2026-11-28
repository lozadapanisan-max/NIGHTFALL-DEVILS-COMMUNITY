const {
    onDocumentCreated,
    onDocumentUpdated
} = require("firebase-functions/v2/firestore");

const {
    onCall,
    HttpsError
} = require("firebase-functions/v2/https");

const {
    initializeApp
} = require("firebase-admin/app");

const {
    getAuth
} = require("firebase-admin/auth");

const {
    getFirestore,
    FieldValue
} = require("firebase-admin/firestore");


/* ==========================================
   INITIALIZE FIREBASE ADMIN
========================================== */

initializeApp();

const db = getFirestore();
const auth = getAuth();


/* ==========================================
   ADMIN EMAILS
   These accounts are allowed to create
   member accounts.
========================================== */

const ADMIN_EMAILS = [
    "nightfalldevils@gmail.com"
];


/* ==========================================
   HELPER
   CHECK IF CALLER IS ADMIN
========================================== */

function isAuthorizedAdmin(request) {

    if (!request.auth) {
        return false;
    }

    const email =
        String(
            request.auth.token.email || ""
        )
            .trim()
            .toLowerCase();

    const tokenRole =
        String(
            request.auth.token.role || ""
        )
            .trim()
            .toLowerCase();

    const tokenAdmin =
        request.auth.token.admin === true;

    return (
        ADMIN_EMAILS.includes(email) ||
        tokenAdmin === true ||
        tokenRole === "admin" ||
        tokenRole === "super admin" ||
        tokenRole === "founder"
    );
}


/* ==========================================
   CREATE MEMBER ACCOUNT
   ==========================================
   ADMIN ONLY

   Creates:

   1. Firebase Authentication account
   2. members/{memberId}
   3. users/{uid}

   PASSWORD IS NEVER STORED IN FIRESTORE.
========================================== */

exports.createMemberAccount =
    onCall(
        async request => {

            /* --------------------------------
               CHECK AUTHENTICATION
            -------------------------------- */

            if (!request.auth) {

                throw new HttpsError(
                    "unauthenticated",
                    "You must be logged in."
                );

            }


            /* --------------------------------
               CHECK ADMIN ACCESS
            -------------------------------- */

            if (!isAuthorizedAdmin(request)) {

                throw new HttpsError(
                    "permission-denied",
                    "Only authorized administrators can create member accounts."
                );

            }


            /* --------------------------------
               READ REQUEST DATA
            -------------------------------- */

            const data =
                request.data || {};


            const displayName =
                String(
                    data.displayName || ""
                )
                    .trim();


            const tiktokUsername =
                String(
                    data.tiktokUsername || ""
                )
                    .trim();


            const email =
                String(
                    data.email || ""
                )
                    .trim()
                    .toLowerCase();


            const password =
                String(
                    data.password || ""
                );


            const memberCode =
                String(
                    data.memberCode || ""
                )
                    .trim();


            const role =
                String(
                    data.role || "Member"
                )
                    .trim();


            const photoURL =
                String(
                    data.photoURL || ""
                )
                    .trim();


            const active =
                data.active !== false;


            const status =
                active
                    ? "approved"
                    : "inactive";


            /* --------------------------------
               VALIDATION
            -------------------------------- */

            if (!displayName) {

                throw new HttpsError(
                    "invalid-argument",
                    "Display name is required."
                );

            }


            if (!email) {

                throw new HttpsError(
                    "invalid-argument",
                    "Email / login username is required."
                );

            }


            if (!password) {

                throw new HttpsError(
                    "invalid-argument",
                    "Password is required."
                );

            }


            if (password.length < 6) {

                throw new HttpsError(
                    "invalid-argument",
                    "Password must be at least 6 characters."
                );

            }


            if (!memberCode) {

                throw new HttpsError(
                    "invalid-argument",
                    "Member code is required."
                );

            }


            /* --------------------------------
               CHECK DUPLICATE EMAIL
            -------------------------------- */

            try {

                await auth.getUserByEmail(
                    email
                );


                throw new HttpsError(
                    "already-exists",
                    "A Firebase Authentication account already exists with this email."
                );

            } catch (error) {

                if (
                    error instanceof HttpsError
                ) {

                    throw error;

                }


                if (
                    error.code !==
                    "auth/user-not-found"
                ) {

                    console.error(
                        "Error checking existing user:",
                        error
                    );

                    throw new HttpsError(
                        "internal",
                        "Unable to check the existing Firebase account."
                    );

                }

            }


            /* --------------------------------
               CREATE FIREBASE AUTH ACCOUNT
            -------------------------------- */

            let userRecord;

            try {

                userRecord =
                    await auth.createUser({

                        email:
                            email,

                        password:
                            password,

                        emailVerified:
                            false,

                        disabled:
                            !active,

                        displayName:
                            displayName

                    });

            } catch (error) {

                console.error(
                    "Failed creating Firebase Auth account:",
                    error
                );


                if (
                    error.code ===
                    "auth/email-already-exists"
                ) {

                    throw new HttpsError(
                        "already-exists",
                        "An account with this email already exists."
                    );

                }


                if (
                    error.code ===
                    "auth/invalid-password"
                ) {

                    throw new HttpsError(
                        "invalid-argument",
                        "The password does not meet Firebase requirements."
                    );

                }


                throw new HttpsError(
                    "internal",
                    error.message ||
                    "Failed to create Firebase Authentication account."
                );

            }


            const uid =
                userRecord.uid;


            /* --------------------------------
               DETERMINE ADMIN ROLE
            -------------------------------- */

            const normalizedRole =
                role
                    .toLowerCase();


            const isAdmin =
                normalizedRole === "admin" ||
                normalizedRole === "super admin" ||
                normalizedRole === "founder";


            /* --------------------------------
               SET CUSTOM CLAIMS
            -------------------------------- */

            try {

                await auth.setCustomUserClaims(
                    uid,
                    {

                        role:
                            role,

                        admin:
                            isAdmin,

                        memberId:
                            null

                    }
                );

            } catch (error) {

                console.error(
                    "Failed setting custom claims:",
                    error
                );


                /*
                 * If claims fail, delete the newly
                 * created Auth account so we don't
                 * leave an incomplete account.
                 */

                try {

                    await auth.deleteUser(
                        uid
                    );

                } catch (deleteError) {

                    console.error(
                        "Failed deleting incomplete Auth account:",
                        deleteError
                    );

                }


                throw new HttpsError(
                    "internal",
                    "Failed to configure the member account."
                );

            }


            /* --------------------------------
               CREATE MEMBER DOCUMENT ID
            -------------------------------- */

            const memberRef =
                db
                    .collection("members")
                    .doc();


            const memberId =
                memberRef.id;


            /* --------------------------------
               UPDATE CLAIMS WITH MEMBER ID
            -------------------------------- */

            try {

                await auth.setCustomUserClaims(
                    uid,
                    {

                        role:
                            role,

                        admin:
                            isAdmin,

                        memberId:
                            memberId

                    }
                );

            } catch (error) {

                console.error(
                    "Failed updating member ID claims:",
                    error
                );


                try {

                    await auth.deleteUser(
                        uid
                    );

                } catch (deleteError) {

                    console.error(
                        "Failed deleting Auth account:",
                        deleteError
                    );

                }


                throw new HttpsError(
                    "internal",
                    "Failed linking the member account."
                );

            }


            /* --------------------------------
               CREATE USERS DOCUMENT
            -------------------------------- */

            try {

                await db
                    .collection("users")
                    .doc(uid)
                    .set({

                        uid:
                            uid,

                        email:
                            email,

                        displayName:
                            displayName,

                        tiktokUsername:
                            tiktokUsername,

                        role:
                            role,

                        status:
                            "active",

                        membershipStatus:
                            "approved",

                        memberId:
                            memberId,

                        memberCode:
                            memberCode,

                        createdAt:
                            FieldValue.serverTimestamp(),

                        updatedAt:
                            FieldValue.serverTimestamp(),

                        createdBy:
                            request.auth.uid,

                        createdByEmail:
                            request.auth.token.email ||
                            ""

                    });

            } catch (error) {

                console.error(
                    "Failed creating users document:",
                    error
                );


                /*
                 * Clean up Auth account if Firestore
                 * user creation fails.
                 */

                try {

                    await auth.deleteUser(
                        uid
                    );

                } catch (deleteError) {

                    console.error(
                        "Failed deleting Auth account after Firestore error:",
                        deleteError
                    );

                }


                throw new HttpsError(
                    "internal",
                    "Failed creating the member user profile."
                );

            }


            /* --------------------------------
               CREATE MEMBERS DOCUMENT
            -------------------------------- */

            try {

                await memberRef.set({

                    uid:
                        uid,

                    displayName:
                        displayName,

                    tiktokUsername:
                        tiktokUsername,

                    email:
                        email,

                    memberCode:
                        memberCode,

                    role:
                        role,

                    active:
                        active,

                    status:
                        status,

                    photoURL:
                        photoURL,

                    authStatus:
                        "created",

                    authEmail:
                        email,

                    authCreatedAt:
                        FieldValue.serverTimestamp(),

                    joinedAt:
                        FieldValue.serverTimestamp(),

                    approvedAt:
                        FieldValue.serverTimestamp(),

                    approvedBy:
                        request.auth.uid,

                    approvedByEmail:
                        request.auth.token.email ||
                        "",

                    createdAt:
                        FieldValue.serverTimestamp(),

                    updatedAt:
                        FieldValue.serverTimestamp()

                });

            } catch (error) {

                console.error(
                    "Failed creating members document:",
                    error
                );


                /*
                 * Clean up both Firestore user
                 * document and Auth account.
                 */

                try {

                    await db
                        .collection("users")
                        .doc(uid)
                        .delete();

                } catch (deleteError) {

                    console.error(
                        "Failed deleting users document:",
                        deleteError
                    );

                }


                try {

                    await auth.deleteUser(
                        uid
                    );

                } catch (deleteError) {

                    console.error(
                        "Failed deleting Auth account:",
                        deleteError
                    );

                }


                throw new HttpsError(
                    "internal",
                    "Failed creating the member record."
                );

            }


            /* --------------------------------
               SUCCESS
            -------------------------------- */

            console.log(
                `Member account created successfully: ${email} / ${memberId}`
            );


            return {

                success:
                    true,

                message:
                    "Member account created successfully.",

                uid:
                    uid,

                memberId:
                    memberId,

                memberCode:
                    memberCode,

                email:
                    email

            };

        }
    );


/* ==========================================
   CREATE AUTH ACCOUNT WHEN MEMBER IS CREATED
========================================== */

exports.createMemberAuthAccount =
    onDocumentCreated(
        "members/{memberId}",
        async event => {

            const snapshot =
                event.data;

            if (!snapshot) {
                return;
            }


            const member =
                snapshot.data();

            const memberId =
                event.params.memberId;


            /*
             * If the member already has
             * a Firebase Auth UID, don't
             * create another account.
             *
             * This is important because
             * createMemberAccount() above
             * already creates the Auth account.
             */

            if (member.uid) {

                console.log(
                    `Member ${memberId} already has UID.`
                );

                return;

            }


            const email =
                String(
                    member.email || ""
                )
                    .trim()
                    .toLowerCase();


            /*
             * Email is required for the
             * Firebase Authentication account.
             */

            if (!email) {

                console.log(
                    `Member ${memberId} has no email.`
                );


                await snapshot.ref.update({

                    authStatus:
                        "email_required",

                    authError:
                        "Member email is required before creating the Firebase Authentication account.",

                    updatedAt:
                        FieldValue.serverTimestamp()

                });

                return;

            }


            try {

                /*
                 * Check whether this email
                 * already exists in Firebase Auth.
                 */

                let userRecord;


                try {

                    userRecord =
                        await auth.getUserByEmail(
                            email
                        );

                } catch (error) {

                    /*
                     * auth/user-not-found means
                     * we can create a new account.
                     */

                    if (
                        error.code ===
                        "auth/user-not-found"
                    ) {

                        userRecord =
                            await auth.createUser({

                                email:
                                    email,

                                emailVerified:
                                    false,

                                disabled:
                                    false,

                                displayName:
                                    member.displayName ||
                                    member.tiktokUsername ||
                                    "NIGHTFALL DEVILS Member"

                            });

                    } else {

                        throw error;

                    }

                }


                /*
                 * Set custom claims.
                 */

                const role =
                    String(
                        member.role ||
                        "Member"
                    )
                        .trim();


                const normalizedRole =
                    role.toLowerCase();


                const isAdmin =
                    normalizedRole === "admin" ||
                    normalizedRole === "super admin" ||
                    normalizedRole === "founder";


                await auth.setCustomUserClaims(
                    userRecord.uid,
                    {

                        role:
                            role,

                        admin:
                            isAdmin,

                        memberId:
                            memberId

                    }
                );


                /*
                 * Update the member document
                 * with the Firebase Auth UID.
                 */

                await snapshot.ref.update({

                    uid:
                        userRecord.uid,

                    authStatus:
                        "created",

                    authCreatedAt:
                        FieldValue.serverTimestamp(),

                    authEmail:
                        email,

                    updatedAt:
                        FieldValue.serverTimestamp()

                });


                console.log(
                    `Firebase Auth account created/linked for ${email}`
                );


            } catch (error) {

                console.error(
                    `Failed to create Auth account for ${memberId}:`,
                    error
                );


                await snapshot.ref.update({

                    authStatus:
                        "error",

                    authError:
                        error.message ||
                        "Unknown Firebase Authentication error.",

                    updatedAt:
                        FieldValue.serverTimestamp()

                });

            }

        }
    );


/* ==========================================
   HANDLE MEMBER ROLE / STATUS CHANGES
========================================== */

exports.updateMemberAuthAccount =
    onDocumentUpdated(
        "members/{memberId}",
        async event => {

            const before =
                event.data.before.data();

            const after =
                event.data.after.data();

            const memberId =
                event.params.memberId;


            /*
             * If there is no Auth UID,
             * there is nothing to update.
             */

            if (!after.uid) {
                return;
            }


            const roleChanged =
                before.role !==
                after.role;


            const statusChanged =
                before.status !==
                after.status;


            const activeChanged =
                before.active !==
                after.active;


            const emailChanged =
                before.email !==
                after.email;


            const nameChanged =
                before.displayName !==
                after.displayName;


            if (
                !roleChanged &&
                !statusChanged &&
                !activeChanged &&
                !emailChanged &&
                !nameChanged
            ) {

                return;

            }


            try {

                const userRecord =
                    await auth.getUser(
                        after.uid
                    );


                const role =
                    String(
                        after.role ||
                        "Member"
                    )
                        .trim();


                const normalizedRole =
                    role.toLowerCase();


                const isAdmin =
                    normalizedRole === "admin" ||
                    normalizedRole === "super admin" ||
                    normalizedRole === "founder";


                /*
                 * Determine whether the account
                 * should be disabled.
                 */

                const normalizedStatus =
                    String(
                        after.status ||
                        ""
                    )
                        .toLowerCase();


                const shouldDisable =
                    after.active === false ||
                    normalizedStatus === "rejected" ||
                    normalizedStatus === "inactive" ||
                    normalizedStatus === "suspended" ||
                    normalizedStatus === "disabled";


                const updateData = {

                    displayName:
                        after.displayName ||
                        after.tiktokUsername ||
                        userRecord.displayName ||
                        "NIGHTFALL DEVILS Member",

                    disabled:
                        shouldDisable

                };


                /*
                 * If email changed, update it.
                 */

                if (
                    after.email &&
                    String(
                        after.email
                    )
                        .trim()
                        .toLowerCase() !==
                    String(
                        userRecord.email || ""
                    )
                        .trim()
                        .toLowerCase()
                ) {

                    updateData.email =
                        String(
                            after.email
                        )
                            .trim()
                            .toLowerCase();

                }


                await auth.updateUser(
                    after.uid,
                    updateData
                );


                /*
                 * Update custom claims.
                 */

                await auth.setCustomUserClaims(
                    after.uid,
                    {

                        role:
                            role,

                        admin:
                            isAdmin,

                        memberId:
                            memberId

                    }
                );


                await event.data.after.ref.update({

                    authStatus:
                        shouldDisable
                            ? "disabled"
                            : "active",

                    updatedAt:
                        FieldValue.serverTimestamp()

                });


                console.log(
                    `Auth account updated for member ${memberId}`
                );


            } catch (error) {

                console.error(
                    `Failed updating Auth account for ${memberId}:`,
                    error
                );


                await event.data.after.ref.update({

                    authStatus:
                        "error",

                    authError:
                        error.message ||
                        "Unknown Firebase Authentication error.",

                    updatedAt:
                        FieldValue.serverTimestamp()

                });

            }

        }
    );
