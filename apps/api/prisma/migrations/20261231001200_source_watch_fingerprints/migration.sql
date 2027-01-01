-- Issue #228: a fingerprint now ignores spacing, so a link added mid-sentence is not a change. That changes every
-- fingerprint, so the saved copies are taken again, from text checked to match the copies of 2026-12-29 exactly.
-- "GSA mileage rates" is left out: it had changed since then, so it keeps its old copy and stays flagged.
-- Every source is due again at once. The trigger that keeps a saved copy is set aside for this one statement.
ALTER TABLE "SourceWatch" DISABLE TRIGGER "SourceWatch_4_keep_saved";

UPDATE "SourceWatch" AS w
SET "savedHash" = n."hash", "status" = 'unchanged', "newHash" = NULL, "reason" = NULL, "checkedAt" = NULL
FROM (VALUES
  ('2 CFR 200.307', 'fab99b2ddea622032b1f0f0b5fd049a9c5766a99e8bfb7e234332b94b84b3cd9'),
  ('2 CFR 200.317', '810f62bb36b6cb18f883d89ffae8268f444ad1f726a676ef3b9a4897bdb5cc10'),
  ('2 CFR 200.318', '987bad39502801a87310d23cff7bc6a9d8ee07a89cb2c53d8dbf7dce585640de'),
  ('2 CFR 200.319', '529381ea81f1cd720eaa1b084ce3028da908a593d14b23fe942811828665a72c'),
  ('2 CFR 200.320', '11e6c5d32ac3c1b194377acbf591f603f87efdddaf795f92392d07d7498fcb8a'),
  ('2 CFR 200.324', '719b2cdfe87a908f58843ef6e9120fa510de70ef23f9753745097bac117149a2'),
  ('2 CFR 200.331', 'faa7fe59cac9d5e040f36203f2b4894e8525969a57d9f26006cb3380111b31bf'),
  ('2 CFR 200.332', '92ec82a9542fd01e761338c69a57115413bf6375209cb3ee72efba508d47b7b0'),
  ('2 CFR 200.432', 'c4c8a80c60e36ef9e89a6125028909e2c11b19d27c5b5dae8fbbbf94c61ef9cd'),
  ('2 CFR 200.439', 'ec2c1d24748e35bd81228def53d52f42e889a9d63779da1b10a883256736087c'),
  ('2 CFR 200.475', 'd29019c386804fb0a79144985568c5b274ab9896e291e89ef086f37592854882'),
  ('2 CFR 2900.1', '2693adbf435a9ef584b14c276bb900ea504afeef7421a8997d52ccce747a343f'),
  ('2 CFR 2900.10', '894e6a37dd0a1498d55c2414bce943fc49cb2374948d9d36ac518a35a33985df'),
  ('2 CFR 2900.16', 'd3ba4df970b7103c5007c74efd5259ea7a6b2f3ed0f83ac5454db6c72ec311e8'),
  ('20 CFR 678.738', '6e60841762a19fdad0317f32fae7e6c3a88deb85f39a398bda050de5b24559c1'),
  ('20 CFR 683.200', '4ed12732d833e1a4106cdaf818044cb8ab01f09bc236b9d4fc9609fd2ac01245'),
  ('20 CFR 683.205', 'd882a8d7b0936da79c90774d490f19cc065b920cfe8ad8f00c99ea0c4aa0d0ad'),
  ('20 CFR 683.215', '6522523c8a4d9276ba34134d528cafd2d4e4c83d363458b8b5301f5f6201e830'),
  ('41 CFR 301-10.132', '6826cff66be6662d180ad5f5bf18a4fca25dc257519368352de3da0afa0cf433'),
  ('41 CFR 301-10.133', 'a4c2991559d6fd3138c65027bc5a7773f5e558d6600e055dc5a2546c1b6415d8'),
  ('41 CFR 301-10.134', 'ccf89d1403239bb41a2492e27dece181fe1e5b4196eb1aefd33603d84312ffcd'),
  ('41 CFR 301-10.135', '56a0934e2ca7266dd5b350c79235cea3f9ff5dfb0d506030750783ce9b7699bf'),
  ('41 CFR 301-10.136', '7f5e87911d71d64a5ef611c5fe0de854976803666d5d13a368a12f37951442cb'),
  ('41 CFR 301-10.141', '3bbed2880afcda2b3647f3943885d9e2adf7ee8f74c46ebc07ecdd8647bfba64'),
  ('41 CFR 301-10.301', 'ce9b73d7ef1c789f531296e408e8a3999163eccd507f3c4c4015732e529f3420'),
  ('41 CFR 301-10.306', '5947a1252bd6aece4bc57b426fd2065bc54908748d04a64b0e97226305b91cd4'),
  ('48 CFR 31.205-46', 'd6c3634c88a07083373fccc9dd6db2840bcf597528c694e18cddcd14e5374969'),
  ('21 Del. C. 2118', 'ed2f73a1f8ee038ff1501172326829cb632c5c0f0d0240c7177e35776d4eab92'),
  ('21 Del. C. 2902', '00032aa1853f65e392a9685cc56480bae34b909d7560912492b9b0887f825d4f'),
  ('29 Del. C. 6902', '9d354995bd293142c2c9d7834acb60027595bd02a847a8315f9b63950969f6c3'),
  ('29 Del. C. 6904', '00e56bc1522c9aa51bfea6450be2b1aeda0a920872ca1711c28a9446cf02cec3'),
  ('29 Del. C. 6908', 'c4e0951b17b39949edc7bd99736119b64320440484fe2dc9eef0a1ecefa2a22f'),
  ('29 Del. C. 6926', '7777b13382b44bf40c9d6b996fb3a61e4a4ab925245f4ca89bda9a8c3d272327'),
  ('29 Del. C. 6960', '73bcfc9c9efc54887d02a743e11b1341e7e02c055caf1cb5b14260ee8e62d973'),
  ('29 Del. C. 6980', '36b16b5a4b69d7ece7fc7cfd39b4a5cabdba96b240be4c58130996d4974fef9b'),
  ('29 Del. C. 6982', '4930e4dcf533bc254779da7f5425168d36d97424adf74d6e9054c3822a97fd32'),
  ('29 Del. C. 6986', '2a6904f4c0240ddf1510ba9aca5471083224764f94ceb805d94843c71e182432'),
  ('29 Del. C. 6989B', '5ca63250f6e53cd94b22350cbe357cece7d9fbb2fa79822932382ae2a297f8f5'),
  ('29 Del. C. 10003', '280ff36e2c2fe1ed8161a9172a758fc9320ecb6cf02254c81671130bb0c6da3a'),
  ('49 U.S.C. 40118', 'e47df357bb1cb6107f806c632d6b41c86fed747401040f9e0dbbe3a4575be647'),
  ('Delaware Executive Order 22', '554766192d35a2b24601b25c23bca5094bbb64a85e11adad426ed13859653d23'),
  ('Delaware Executive Order 49', '502f7ad9a973a1a93c0412235b5ddfeb2fc05f66ab9c1bdc34eee7804f2008a1')
) AS n("citation", "hash")
WHERE w."citation" = n."citation";

ALTER TABLE "SourceWatch" ENABLE TRIGGER "SourceWatch_4_keep_saved";

UPDATE "SourceWatch" SET "status" = 'unchanged', "newHash" = NULL, "reason" = NULL, "checkedAt" = NULL
WHERE "citation" = 'GSA mileage rates';
